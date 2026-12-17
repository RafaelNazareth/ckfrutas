import { createHash } from 'node:crypto';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  CONTAS_RECEBIMENTO,
  ErroValorInvalido,
  FORMAS_PAGAMENTO,
  FUSO_LOJA,
  UNIDADES,
  calcularDevolucao,
  calcularVenda,
  eanDoLivrinho,
  ehUnidade,
  pode,
  somarDias,
  totalItem,
  type ContaRecebimento,
  type FormaPagamento,
  type Perfil,
} from '@frutas/dominio';
import { ErroHttp, ErroIntegridade, exigir, parametroId, validar, type UsuarioSessao } from '../http.ts';
import { iso, num, type Banco, type Executor } from '../banco.ts';
import { classificarErroBanco, codigoPg } from '../errosBanco.ts';
import { uuidv7 } from '../util.ts';
import { fotoUrlDaLinha, sqlFotoUrl } from '../fotos.ts';
import { aplicarMovimentacao } from './estoque.ts';

/**
 * Caixa do balcão (bloco 3). Contrato de sincronização: docs/analise/11_ESPECIFICACAO_SINCRONIZACAO.md.
 * - O id da venda é gerado no caixa e é a chave de idempotência (operacao_recebida.id = venda.id).
 * - Cada venda é processada em transação própria; uma venda inválida não bloqueia as outras do lote.
 * - A venda offline é um fato: falta de estoque, preço diferente do cadastro, desconto sem permissão,
 *   sequência fora de ordem ou relógio adiantado NÃO rejeitam; viram conflito.
 * - Nada que o caixa mandou some sem rastro: toda rejeição fica em operacao_recebida (ou em conflito, se não
 *   houver id válido) com o payload original.
 * - Erro transitório do banco (errosBanco.ts) é re-tentado; persistindo, o lote responde 503 e o caixa reenvia
 *   (as vendas já gravadas voltam como JA_APLICADA). Erro de dado do banco vira REJEITADA "erro ao gravar".
 * - Qualquer outro erro numa venda (bug, ErroIntegridade, código PG não tratado) NÃO derruba o lote: é logado com
 *   vendaId/dispositivoId e a venda fica FORA da resposta; o caixa (apps/web/.../caixa/fila.ts) trata a ausência
 *   como PENDENTE e reenvia depois. Assim uma venda problemática não trava a fila para sempre.
 */

/** Tolerância do relógio do caixa no futuro antes de registrar RELOGIO_DIVERGENTE. PROVISÓRIO: doc 11 §11.4 item 5 ("limite a definir"). */
const TOLERANCIA_RELOGIO_MS = 5 * 60_000;
const MAX_VENDAS_POR_LOTE = 100;
/** Tentativas por venda diante de erro transitório do banco (1 + 2 novas). */
const MAX_TENTATIVAS = 3;
const ESPERA_BASE_MS = 25;
const MAX_INTEGER_PG = 2_147_483_647;

const contaSchema = z.enum(Object.keys(CONTAS_RECEBIMENTO) as [ContaRecebimento, ...ContaRecebimento[]]);

/** O PostgreSQL não guarda o caractere NUL em texto (nem em jsonb): recusa na validação em vez de estourar no banco. */
const textoSemNul = (max: number) =>
  z
    .string()
    .refine((s) => !s.includes('\u0000'), 'caractere NUL (\\u0000) não é permitido')
    .transform((s) => s.trim())
    .pipe(z.string().max(max));

const vendaSchema = z.object({
  id: z.uuid(),
  sequencia: z.number().int().positive(),
  versaoSchema: z.number().int().positive().max(MAX_INTEGER_PG).optional(),
  criadaEm: z.iso.datetime({ offset: true }),
  /** Quem fez a venda no caixa (pode ser diferente de quem sincroniza). Sem ele, vale quem sincroniza. */
  usuarioId: z.uuid().nullable().optional(),
  clienteId: z.uuid().nullable().optional(),
  descontoCentavos: z.number().int().min(0).optional(),
  totalCentavos: z.number().int().min(0),
  observacao: textoSemNul(500).nullable().optional(),
  itens: z
    .array(
      z.object({
        produtoId: z.uuid(),
        quantidadeMilesimos: z.number().int().positive(),
        precoUnitarioCentavos: z.number().int().min(0),
        codigoLido: textoSemNul(60).nullable().optional(),
        origemPeso: z.enum(['BALANCA', 'DIGITADO']).nullable().optional(),
      }),
    )
    .min(1)
    .max(200),
  pagamentos: z
    .array(
      z.object({
        forma: z.enum(FORMAS_PAGAMENTO),
        valorCentavos: z.number().int().positive(),
        recebidoCentavos: z.number().int().min(0).nullable().optional(),
        contaRecebimento: contaSchema.nullable().optional(),
      }),
    )
    .max(10),
});
type VendaRecebida = z.infer<typeof vendaSchema>;

type Status = 'APLICADA' | 'JA_APLICADA' | 'REJEITADA';
interface ConflitoResposta {
  tipo: string;
  descricao: string;
}
interface ResultadoSync {
  id: string | null;
  status: Status;
  motivo?: string;
  totalCentavos?: number;
  conflitos?: ConflitoResposta[];
}

/** Erro de regra dentro do processamento de uma venda: vira REJEITADA (não derruba o lote). */
function ehErroDeRegra(erro: unknown): erro is Error {
  return erro instanceof ErroValorInvalido || (erro instanceof ErroHttp && erro.status < 500);
}

/** JSON com chaves em ordem: o mesmo conteúdo gera o mesmo hash, qualquer que seja a ordem das chaves. */
function jsonCanonico(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(jsonCanonico).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${jsonCanonico(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

function hashPayload(v: unknown): string {
  return createHash('sha256').update(jsonCanonico(v)).digest('hex');
}

/** Texto aceitável pelo PostgreSQL: NUL e surrogates soltos viram U+FFFD. */
function limparTexto(s: string): string {
  return s.replace(/\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '�');
}

/** Payload como o caixa mandou, só com os textos limpos para caber em jsonb. */
export function paraJsonb(v: unknown): string {
  const limpar = (x: unknown): unknown => {
    if (typeof x === 'string') return limparTexto(x);
    if (Array.isArray(x)) return x.map(limpar);
    if (x !== null && typeof x === 'object') {
      return Object.fromEntries(Object.entries(x).map(([k, y]) => [limparTexto(k), limpar(y)]));
    }
    return x;
  };
  return JSON.stringify(limpar(v) ?? null);
}

/** Campos de operacao_recebida extraídos de um payload qualquer, sem nunca estourar tipo/limite do banco. */
function camposSeguros(bruto: unknown) {
  const o = (bruto !== null && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>;
  const inteiro = (x: unknown, max: number) => (Number.isSafeInteger(x) && (x as number) > 0 && (x as number) <= max ? (x as number) : null);
  let ocorridoEm: string | null = null;
  if (z.iso.datetime({ offset: true }).safeParse(o.criadaEm).success) {
    const d = new Date(Date.parse(o.criadaEm as string));
    if (d.getUTCFullYear() >= 1 && d.getUTCFullYear() <= 9999) ocorridoEm = d.toISOString();
  }
  return {
    sequencia: inteiro(o.sequencia, Number.MAX_SAFE_INTEGER),
    versaoSchema: inteiro(o.versaoSchema, MAX_INTEGER_PG) ?? 1,
    ocorridoEm, // null → hora do servidor
  };
}

function ordenarConflitos(c: ConflitoResposta[]): ConflitoResposta[] {
  return [...c].sort((a, b) => a.tipo.localeCompare(b.tipo) || a.descricao.localeCompare(b.descricao));
}

async function registrarConflito(
  tx: Executor,
  vendaId: string | null,
  c: ConflitoResposta,
  extra: { payload?: string; hash?: string } = {},
): Promise<void> {
  await tx.query(
    `INSERT INTO conflito (id, tipo, referencia_tipo, referencia_id, descricao, payload, hash_payload)
     VALUES ($1, $2, 'VENDA', $3, $4, $5::jsonb, $6)`,
    [uuidv7(), c.tipo, vendaId, c.descricao, extra.payload ?? null, extra.hash ?? null],
  );
}

/** Conflito com payload, sem empilhar repetidos quando o caixa reenvia a mesma coisa. */
async function registrarConflitoUnico(
  db: Executor,
  vendaId: string | null,
  c: ConflitoResposta,
  bruto: unknown,
  hash: string,
): Promise<void> {
  const [ja] = await db.query(
    `SELECT 1 FROM conflito
      WHERE referencia_id IS NOT DISTINCT FROM $1::uuid AND tipo = $2 AND hash_payload = $3 AND descricao = $4`,
    [vendaId, c.tipo, hash, c.descricao],
  );
  if (!ja) await registrarConflito(db, vendaId, c, { payload: paraJsonb(bruto), hash });
}

/**
 * Atualiza a última sequência do caixa (doc 11 §11.4). Nunca bloqueia: lacuna (faltou venda no meio) e
 * sequência repetida/regressiva (id novo com número já usado — caixa reinstalado, relógio/contador voltou) viram conflito.
 */
async function conferirSequencia(tx: Executor, dispositivoId: string, sequencia: number): Promise<ConflitoResposta[]> {
  const [d] = await tx.query<{ ultima: unknown }>(
    'SELECT ultima_sequencia_recebida AS ultima FROM dispositivo WHERE id = $1 FOR UPDATE',
    [dispositivoId],
  );
  const ultima = num(d?.ultima);
  await tx.query(
    `UPDATE dispositivo SET ultima_sequencia_recebida = greatest(ultima_sequencia_recebida, $2), ultimo_contato_em = now()
      WHERE id = $1`,
    [dispositivoId, sequencia],
  );
  if (sequencia <= ultima) {
    return [
      {
        tipo: 'SEQUENCIA_REGRESSIVA',
        descricao: `caixa ${dispositivoId}: venda nova com sequência ${sequencia}, mas já tinha recebido até ${ultima}`,
      },
    ];
  }
  if (sequencia > ultima + 1) {
    return [{ tipo: 'LACUNA_SEQUENCIA', descricao: `caixa ${dispositivoId}: esperava sequência ${ultima + 1}, recebeu ${sequencia}` }];
  }
  return [];
}

interface ContextoLote {
  dispositivoId: string;
  usuario: UsuarioSessao;
  log: FastifyBaseLogger;
}

/** Recebido = o que o caixa mandou (bruto), seu hash canônico e o id (se válido). */
interface Recebido {
  id: string;
  bruto: unknown;
  hash: string;
}

const MOTIVO_DIVERGENTE = 'id repetido com conteúdo diferente';

/** Resultado de uma operação já recebida antes (idempotência), ou null se o id é novo. */
async function resultadoExistente(db: Executor, r: Recebido, lote: ContextoLote): Promise<ResultadoSync | null> {
  const [op] = await db.query<{
    resultado: 'APLICADA' | 'REJEITADA';
    motivo: string | null;
    hash_payload: string;
    dispositivo_id: string;
  }>('SELECT resultado, motivo, hash_payload, dispositivo_id FROM operacao_recebida WHERE id = $1', [r.id]);
  if (!op) return null;

  let totalCentavos = 0;
  if (op.resultado === 'APLICADA') {
    const [v] = await db.query<{ t: unknown }>('SELECT total_centavos AS t FROM venda WHERE id = $1', [r.id]);
    if (!v) throw new ErroIntegridade(`operação ${r.id} consta como APLICADA, mas a venda não está gravada`);
    totalCentavos = num(v.t);
  }

  // Mesmo id com outro conteúdo (ou de outro caixa): a original continua valendo; a nova fica registrada.
  if (op.hash_payload !== r.hash || op.dispositivo_id !== lote.dispositivoId) {
    const conflito = {
      tipo: 'PAYLOAD_DIVERGENTE',
      descricao:
        `${MOTIVO_DIVERGENTE}: original hash ${op.hash_payload} (caixa ${op.dispositivo_id}); ` +
        `recebido hash ${r.hash} (caixa ${lote.dispositivoId})`,
    };
    await registrarConflitoUnico(db, r.id, conflito, r.bruto, r.hash);
    lote.log.warn({ vendaId: r.id, hashOriginal: op.hash_payload, hashRecebido: r.hash }, conflito.descricao);
    // Original aplicada: a venda está gravada (vale a original) → o caixa deve dar como enviada, com aviso.
    if (op.resultado === 'APLICADA') return { id: r.id, status: 'JA_APLICADA', totalCentavos, conflitos: [conflito] };
    return { id: r.id, status: 'REJEITADA', motivo: MOTIVO_DIVERGENTE, conflitos: [conflito] };
  }

  const conflitos = ordenarConflitos(
    await db.query<ConflitoResposta>(
      "SELECT tipo, descricao FROM conflito WHERE referencia_id = $1 AND tipo <> 'PAYLOAD_DIVERGENTE'",
      [r.id],
    ),
  );
  return op.resultado === 'REJEITADA'
    ? { id: r.id, status: 'REJEITADA', motivo: op.motivo ?? 'rejeitada', conflitos }
    : { id: r.id, status: 'JA_APLICADA', totalCentavos, conflitos };
}

interface ProdutoCadastro {
  id: string;
  nome: string;
  unidade: string;
  codigo_curto: number;
  preco_centavos: unknown;
}

async function aplicarVenda(tx: Executor, v: VendaRecebida, r: Recebido, lote: ContextoLote): Promise<ResultadoSync> {
  const conflitos: ConflitoResposta[] = [];
  const { dispositivoId } = lote;

  // Reserva o id (PK) antes de tudo: duas sincronizações simultâneas da mesma venda não aplicam duas vezes.
  await tx.query(
    `INSERT INTO operacao_recebida (id, dispositivo_id, sequencia, tipo, versao_schema, ocorrido_em, resultado, hash_payload)
     VALUES ($1, $2, $3, 'VENDA_CONCLUIDA', $4, $5, 'APLICADA', $6)`,
    [v.id, dispositivoId, v.sequencia, v.versaoSchema ?? 1, v.criadaEm, r.hash],
  );

  // Autoria: quem fez a venda no caixa (pode já estar desativado — a venda é um fato); sem usuarioId, quem sincroniza.
  let vendedor: { id: string; perfil: Perfil } = { id: lote.usuario.id, perfil: lote.usuario.perfil };
  if (v.usuarioId) {
    const [u] = await tx.query<{ id: string; perfil: Perfil }>('SELECT id, perfil FROM usuario WHERE id = $1', [v.usuarioId]);
    if (!u) throw new ErroValorInvalido(`usuário ${v.usuarioId} (quem fez a venda) não existe`);
    vendedor = u;
  }
  // A venda já aconteceu no balcão: perfil sem permissão de vender vira conflito para a dona conferir, não rejeição.
  if (!pode(vendedor.perfil, 'venda.registrar')) {
    conflitos.push({
      tipo: 'AUTORIA_INVALIDA',
      descricao: `venda atribuída a usuário sem permissão de vender (perfil ${vendedor.perfil})`,
    });
  }

  const ids = [...new Set(v.itens.map((i) => i.produtoId.toLowerCase()))];
  const produtos = new Map(
    (
      await tx.query<ProdutoCadastro>(
        'SELECT id, nome, unidade, codigo_curto, preco_centavos FROM produto WHERE id = ANY($1::uuid[])',
        [ids],
      )
    ).map((p) => [p.id.toLowerCase(), p]),
  );
  const itens = v.itens.map((i, n) => {
    const p = produtos.get(i.produtoId.toLowerCase());
    if (!p) throw new ErroValorInvalido(`item ${n + 1}: produto ${i.produtoId} não existe`);
    // Cadastro corrompido não é culpa da venda: erro interno (o caixa reenvia), sem rejeição permanente.
    if (!ehUnidade(p.unidade)) throw new ErroIntegridade(`item ${n + 1}: unidade desconhecida no produto ${p.nome} (${p.unidade})`);
    try {
      totalItem({ unidade: p.unidade, quantidadeMilesimos: i.quantidadeMilesimos, precoUnitarioCentavos: i.precoUnitarioCentavos });
    } catch (e) {
      if (e instanceof ErroValorInvalido) throw new ErroValorInvalido(`item ${n + 1} (${p.nome}): ${e.message}`);
      throw e;
    }
    return { ...i, produtoId: p.id, produto: p, unidade: p.unidade };
  });

  const clienteId = v.clienteId ?? null;
  if (clienteId) {
    const [c] = await tx.query('SELECT id FROM cliente WHERE id = $1', [clienteId]);
    if (!c) throw new ErroValorInvalido(`cliente ${clienteId} não existe`);
  }

  // O total mostrado ao cliente no caixa precisa bater com o cálculo do servidor (mesmas regras do domínio).
  const subtotal = itens.reduce((s, i) => s + totalItem(i), 0);
  const esperado = subtotal - (v.descontoCentavos ?? 0);
  if (v.totalCentavos !== esperado) {
    throw new ErroValorInvalido(`total informado pelo caixa (${v.totalCentavos}) diferente do calculado (${esperado})`);
  }
  // O desconto já foi dado no balcão: a permissão vira conflito, não rejeição. PROVISÓRIO: Q-020.
  const calc = calcularVenda({
    itens,
    descontoCentavos: v.descontoCentavos ?? 0,
    pagamentos: v.pagamentos as { forma: FormaPagamento; valorCentavos: number }[],
    clienteId,
    podeDarDesconto: true,
  });
  if (calc.descontoCentavos > 0 && !pode(vendedor.perfil, 'venda.desconto')) {
    conflitos.push({
      tipo: 'DESCONTO_SEM_PERMISSAO',
      descricao: `desconto de ${calc.descontoCentavos} centavos dado por usuário sem permissão (perfil ${vendedor.perfil})`,
    });
  }

  conflitos.push(...(await conferirSequencia(tx, dispositivoId, v.sequencia)));
  // Venda guarda a data do caixa; estoque e fiado nunca ficam no futuro (usam a hora do servidor nesse caso).
  // Data no futuro além da tolerância (achado injecao-03-futuro): a venda vai com a hora do servidor; a do caixa fica no conflito.
  const instanteCaixa = Date.parse(v.criadaEm);
  let criadaEmGravada = v.criadaEm;
  if (instanteCaixa > Date.now() + TOLERANCIA_RELOGIO_MS) {
    criadaEmGravada = new Date().toISOString();
    conflitos.push({
      tipo: 'RELOGIO_DIVERGENTE',
      descricao: `venda com data no futuro (${v.criadaEm}); gravada com a hora do servidor; confira o relógio do caixa`,
    });
  }
  const ocorridoEm = instanteCaixa <= Date.now() ? v.criadaEm : null; // null → now() do servidor

  await tx.query(
    `INSERT INTO venda (id, canal, dispositivo_id, sequencia, usuario_id, cliente_id, subtotal_centavos, desconto_centavos,
                        total_centavos, troco_centavos, observacao, criada_em)
     VALUES ($1, 'BALCAO', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      v.id,
      dispositivoId,
      v.sequencia,
      vendedor.id,
      clienteId,
      calc.subtotalCentavos,
      calc.descontoCentavos,
      calc.totalCentavos,
      calc.trocoCentavos,
      v.observacao ?? null,
      criadaEmGravada,
    ],
  );

  for (const [n, i] of itens.entries()) {
    const precoCadastro = num(i.produto.preco_centavos);
    await tx.query(
      `INSERT INTO item_venda (id, venda_id, ordem, produto_id, nome_snapshot, unidade_snapshot, codigo_curto_snapshot,
                               quantidade_milesimos, preco_unitario_centavos, preco_cadastro_centavos, subtotal_centavos,
                               codigo_lido, origem_peso)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        uuidv7(),
        v.id,
        n + 1,
        i.produtoId,
        i.produto.nome,
        i.unidade,
        i.produto.codigo_curto,
        i.quantidadeMilesimos,
        i.precoUnitarioCentavos,
        precoCadastro,
        calc.subtotaisItens[n],
        i.codigoLido ?? null,
        i.origemPeso ?? null,
      ],
    );
    if (i.precoUnitarioCentavos !== precoCadastro) {
      conflitos.push({
        tipo: 'PRECO_DIVERGENTE',
        descricao: `${i.produto.nome}: vendido a ${i.precoUnitarioCentavos} centavos, cadastro atual ${precoCadastro}`,
      });
    }
  }

  // Baixa o estoque sempre em ordem de produto_id: transações simultâneas travam saldo_estoque na mesma ordem (sem deadlock).
  const porProduto = [...itens].sort((a, b) => (a.produtoId < b.produtoId ? -1 : a.produtoId > b.produtoId ? 1 : 0));
  for (const i of porProduto) {
    const saldo = await aplicarMovimentacao(tx, {
      produtoId: i.produtoId,
      tipo: 'VENDA_BALCAO',
      deltaMilesimos: -i.quantidadeMilesimos,
      origemTipo: 'VENDA',
      origemId: v.id,
      usuarioId: vendedor.id,
      ocorridoEm: ocorridoEm ?? undefined,
      dispositivoId,
      operacaoId: v.id,
    });
    if (saldo < 0) {
      conflitos.push({ tipo: 'ESTOQUE_NEGATIVO', descricao: `${i.produto.nome}: saldo ficou ${saldo} milésimos` });
    }
  }

  for (const [n, p] of v.pagamentos.entries()) {
    await tx.query(
      `INSERT INTO pagamento_venda (id, venda_id, ordem, forma, valor_centavos, recebido_centavos, conta_recebimento)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [uuidv7(), v.id, n + 1, p.forma, p.valorCentavos, p.recebidoCentavos ?? null, p.contaRecebimento ?? null],
    );
  }

  // Fiado no balcão → DÉBITO no livro do fiado, ligado à venda. PROVISÓRIO: Q-012 (ver dominio/venda.ts).
  if (calc.fiadoCentavos > 0 && clienteId) {
    await tx.query(
      `INSERT INTO lancamento_fiado (id, cliente_id, tipo, valor_centavos, descricao, venda_id, usuario_id,
                                     dispositivo_id, operacao_id, ocorrido_em)
       VALUES ($1, $2, 'DEBITO', $3, $4, $5, $6, $7, $8, coalesce($9::timestamptz, now()))`,
      [
        uuidv7(),
        clienteId,
        calc.fiadoCentavos,
        `Venda no balcão nº ${v.sequencia}`,
        v.id,
        vendedor.id,
        dispositivoId,
        v.id,
        ocorridoEm,
      ],
    );
  }

  for (const c of conflitos) await registrarConflito(tx, v.id, c);
  return { id: v.id, status: 'APLICADA', totalCentavos: calc.totalCentavos, conflitos: ordenarConflitos(conflitos) };
}

/**
 * Grava a rejeição com o payload original (operacao_recebida + conflito OPERACAO_REJEITADA).
 * `conferirSeq`: só quando a estrutura é válida (sem estrutura, a sequência não é confiável).
 */
async function registrarRejeicao(
  tx: Executor,
  r: Recebido,
  lote: ContextoLote,
  motivo: string,
  conferirSeq: boolean,
): Promise<ResultadoSync> {
  const campos = camposSeguros(r.bruto);
  motivo = limparTexto(motivo);
  await tx.query(
    `INSERT INTO operacao_recebida (id, dispositivo_id, sequencia, tipo, versao_schema, ocorrido_em, resultado, motivo,
                                    hash_payload, payload)
     VALUES ($1, $2, $3, 'VENDA_CONCLUIDA', $4, coalesce($5::timestamptz, now()), 'REJEITADA', $6, $7, $8::jsonb)`,
    [r.id, lote.dispositivoId, campos.sequencia ?? 0, campos.versaoSchema, campos.ocorridoEm, motivo, r.hash, paraJsonb(r.bruto)],
  );
  const conflitos =
    conferirSeq && campos.sequencia !== null ? await conferirSequencia(tx, lote.dispositivoId, campos.sequencia) : [];
  const qual = campos.sequencia !== null ? `nº ${campos.sequencia}` : r.id;
  conflitos.push({ tipo: 'OPERACAO_REJEITADA', descricao: `venda ${qual} do caixa rejeitada: ${motivo}` });
  for (const c of conflitos) await registrarConflito(tx, r.id, c);
  return { id: r.id, status: 'REJEITADA', motivo, conflitos: ordenarConflitos(conflitos) };
}

/** Venda sem id válido: não há chave para operacao_recebida; o rastro fica em conflito (hash + payload + caixa). */
async function rejeitarSemId(db: Executor, bruto: unknown, hash: string, lote: ContextoLote, motivo: string): Promise<ResultadoSync> {
  motivo = limparTexto(motivo);
  const conflito = {
    tipo: 'OPERACAO_REJEITADA',
    descricao: `venda sem id válido recebida do caixa ${lote.dispositivoId} (hash ${hash}): ${motivo}`,
  };
  await registrarConflitoUnico(db, null, conflito, bruto, hash);
  lote.log.warn({ dispositivoId: lote.dispositivoId, hashPayload: hash }, `venda sem id válido rejeitada (hash ${hash}): ${motivo}`);
  return { id: null, status: 'REJEITADA', motivo, conflitos: [conflito] };
}

function motivoDeZod(erro: z.ZodError): string {
  return `dados inválidos: ${erro.issues.map((i) => `${i.path.join('.') || '(venda)'}: ${i.message}`).join('; ')}`;
}

/** Processa uma venda do lote. Erros transitórios do banco sobem (quem chama re-tenta). */
async function sincronizarVenda(banco: Banco, bruto: unknown, lote: ContextoLote): Promise<ResultadoSync> {
  const hash = hashPayload(bruto);
  const idValido = z.uuid().safeParse((bruto as { id?: unknown } | null)?.id);
  const parse = vendaSchema.safeParse(bruto);
  if (!idValido.success) {
    return rejeitarSemId(banco, bruto, hash, lote, parse.success ? 'id inválido' : motivoDeZod(parse.error));
  }
  const r: Recebido = { id: idValido.data, bruto, hash };

  const existente = await resultadoExistente(banco, r, lote);
  if (existente) return existente;

  const rejeitar = async (motivo: string, conferirSeq: boolean): Promise<ResultadoSync> => {
    try {
      return await banco.transacao((tx) => registrarRejeicao(tx, r, lote, motivo, conferirSeq));
    } catch (erro) {
      // Outra sincronização gravou a mesma operação ao mesmo tempo: vale o que ficou gravado.
      if (classificarErroBanco(erro) === 'DUPLICADO') {
        const ja = await resultadoExistente(banco, r, lote);
        if (ja) return ja;
        // 23505 sem operação gravada: estado inesperado. Nunca relança cru (viraria 409, que pausa o caixa).
        throw new ErroIntegridade(`rejeição da venda ${r.id} colidiu (23505) sem operação gravada`, { cause: erro });
      }
      throw erro;
    }
  };

  if (!parse.success) return rejeitar(motivoDeZod(parse.error), false);
  const v = parse.data;

  try {
    return await banco.transacao((tx) => aplicarVenda(tx, v, r, lote));
  } catch (erro) {
    if (ehErroDeRegra(erro)) return rejeitar(erro.message, true);
    const classe = classificarErroBanco(erro);
    if (classe === 'DUPLICADO') {
      const ja = await resultadoExistente(banco, r, lote);
      if (ja) return ja;
    }
    if (classe === 'DADOS' || classe === 'DUPLICADO') {
      const motivo = `erro ao gravar (código PG ${codigoPg(erro)})`;
      lote.log.warn({ vendaId: r.id, codigoPg: codigoPg(erro), err: erro }, `venda ${r.id} rejeitada: ${motivo}`);
      return rejeitar(motivo, true);
    }
    throw erro;
  }
}

const esperar = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/** Re-tenta a operação diante de erro transitório do banco; persistindo, o erro sobe (handler global → 503). */
async function comRetentativas<T>(log: FastifyBaseLogger, fn: () => Promise<T>): Promise<T> {
  for (let tentativa = 1; ; tentativa += 1) {
    try {
      return await fn();
    } catch (erro) {
      if (classificarErroBanco(erro) !== 'TRANSITORIO' || tentativa >= MAX_TENTATIVAS) throw erro;
      log.warn(
        { codigoPg: codigoPg(erro), tentativa },
        `erro transitório do banco (código PG ${codigoPg(erro)}); tentativa ${tentativa} de ${MAX_TENTATIVAS}, tentando de novo`,
      );
      await esperar(ESPERA_BASE_MS * 2 ** (tentativa - 1));
    }
  }
}


interface LinhaVenda {
  id: string;
  canal: string;
  status: string;
  sequencia: unknown;
  dispositivo_id: string;
  dispositivo_nome: string | null;
  usuario_id: string;
  usuario_nome: string;
  cliente_id: string | null;
  cliente_nome: string | null;
  subtotal_centavos: unknown;
  desconto_centavos: unknown;
  total_centavos: unknown;
  troco_centavos: unknown;
  observacao: string | null;
  criada_em: unknown;
  recebida_em: unknown;
  cancelada_em: unknown;
  cancelada_por_nome: string | null;
  motivo_cancelamento: string | null;
  devolvido_centavos: unknown;
}

const SELECT_VENDA = `
  SELECT v.*, d.nome AS dispositivo_nome, u.nome AS usuario_nome, c.nome AS cliente_nome, uc.nome AS cancelada_por_nome,
         (SELECT coalesce(sum(dv.valor_centavos), 0) FROM devolucao_venda dv WHERE dv.venda_id = v.id) AS devolvido_centavos
    FROM venda v
    JOIN usuario u ON u.id = v.usuario_id
    LEFT JOIN dispositivo d ON d.id = v.dispositivo_id
    LEFT JOIN cliente c ON c.id = v.cliente_id
    LEFT JOIN usuario uc ON uc.id = v.cancelada_por`;

function cabecalhoVenda(l: LinhaVenda) {
  return {
    id: l.id,
    canal: l.canal,
    status: l.status,
    sequencia: num(l.sequencia),
    dispositivoId: l.dispositivo_id,
    dispositivoNome: l.dispositivo_nome,
    usuarioId: l.usuario_id,
    usuarioNome: l.usuario_nome,
    clienteId: l.cliente_id,
    clienteNome: l.cliente_nome,
    subtotalCentavos: num(l.subtotal_centavos),
    descontoCentavos: num(l.desconto_centavos),
    totalCentavos: num(l.total_centavos),
    trocoCentavos: num(l.troco_centavos),
    observacao: l.observacao,
    criadaEm: iso(l.criada_em),
    recebidaEm: iso(l.recebida_em),
    canceladaEm: l.cancelada_em === null ? null : iso(l.cancelada_em),
    canceladaPorNome: l.cancelada_por_nome,
    motivoCancelamento: l.motivo_cancelamento,
    /** Soma das devoluções parciais desta venda (Q-015); o total da venda não muda. */
    devolvidoCentavos: num(l.devolvido_centavos),
  };
}

async function buscarVenda(db: Executor, id: string) {
  const [l] = await db.query<LinhaVenda>(`${SELECT_VENDA} WHERE v.id = $1`, [id]);
  if (!l) throw new ErroHttp(404, 'venda não encontrada');
  const itens = await db.query<Record<string, unknown>>(
    `SELECT i.*, (SELECT coalesce(sum(x.quantidade_milesimos), 0) FROM item_devolucao x WHERE x.item_venda_id = i.id) AS devolvido
       FROM item_venda i WHERE i.venda_id = $1 ORDER BY i.ordem`,
    [id],
  );
  const pagamentos = await db.query<Record<string, unknown>>(
    'SELECT * FROM pagamento_venda WHERE venda_id = $1 ORDER BY ordem',
    [id],
  );
  const devolucoes = await db.query<{ id: string; motivo: string; valor_centavos: unknown; usuario_nome: string; criada_em: unknown }>(
    `SELECT d.id, d.motivo, d.valor_centavos, u.nome AS usuario_nome, d.criada_em
       FROM devolucao_venda d JOIN usuario u ON u.id = d.usuario_id
      WHERE d.venda_id = $1 ORDER BY d.criada_em, d.id`,
    [id],
  );
  const itensDev = await db.query<{ devolucao_id: string; item_venda_id: string; nome: string; unidade: string; quantidade_milesimos: unknown }>(
    `SELECT x.devolucao_id, x.item_venda_id, i.nome_snapshot AS nome, i.unidade_snapshot AS unidade, x.quantidade_milesimos
       FROM item_devolucao x JOIN item_venda i ON i.id = x.item_venda_id JOIN devolucao_venda d ON d.id = x.devolucao_id
      WHERE d.venda_id = $1 ORDER BY i.ordem`,
    [id],
  );
  const pagsDev = await db.query<{ devolucao_id: string; forma: FormaPagamento; valor_centavos: unknown }>(
    `SELECT p.devolucao_id, p.forma, p.valor_centavos
       FROM pagamento_devolucao p JOIN devolucao_venda d ON d.id = p.devolucao_id
      WHERE d.venda_id = $1 ORDER BY p.id`,
    [id],
  );
  return {
    ...cabecalhoVenda(l),
    itens: itens.map((i) => ({
      id: i.id as string,
      /** Quanto deste item já foi devolvido (Q-015). */
      devolvidoMilesimos: num(i.devolvido),
      produtoId: i.produto_id,
      nome: i.nome_snapshot,
      unidade: i.unidade_snapshot,
      codigoCurto: i.codigo_curto_snapshot,
      quantidadeMilesimos: num(i.quantidade_milesimos),
      precoUnitarioCentavos: num(i.preco_unitario_centavos),
      precoCadastroCentavos: i.preco_cadastro_centavos === null ? null : num(i.preco_cadastro_centavos),
      subtotalCentavos: num(i.subtotal_centavos),
      codigoLido: i.codigo_lido,
      origemPeso: i.origem_peso,
    })),
    pagamentos: pagamentos.map((p) => ({
      forma: p.forma,
      valorCentavos: num(p.valor_centavos),
      recebidoCentavos: p.recebido_centavos === null ? null : num(p.recebido_centavos),
      contaRecebimento: p.conta_recebimento,
    })),
    /** Devoluções parciais (Q-015), da mais antiga para a mais nova. */
    devolucoes: devolucoes.map((d) => ({
      id: d.id,
      motivo: d.motivo,
      valorCentavos: num(d.valor_centavos),
      usuarioNome: d.usuario_nome,
      criadaEm: iso(d.criada_em),
      itens: itensDev
        .filter((x) => x.devolucao_id === d.id)
        .map((x) => ({ itemId: x.item_venda_id, nome: x.nome, unidade: x.unidade, quantidadeMilesimos: num(x.quantidade_milesimos) })),
      pagamentos: pagsDev
        .filter((p) => p.devolucao_id === d.id)
        .map((p) => ({ forma: p.forma, valorCentavos: num(p.valor_centavos) })),
    })),
  };
}

export async function rotasVendas(app: FastifyInstance): Promise<void> {
  const { banco } = app;

  /** Pacote enxuto para o caixa guardar offline (doc 10 §10.4). `?versao=` evita baixar de novo se nada mudou. */
  app.get('/api/caixa/catalogo', async (req) => {
    exigir(req, 'venda.registrar');
    const { versao } = validar(z.object({ versao: z.string().max(64).optional() }), req.query);
    const linhas = await banco.query<Record<string, unknown>>(
      `SELECT p.id, p.codigo_curto, p.nome, p.unidade, p.preco_centavos, p.esgotado_manual, p.botao_caixa, p.icone,
              ${sqlFotoUrl('p')} AS foto_url_tela, c.nome AS categoria_nome, coalesce(s.quantidade_milesimos, 0) AS saldo,
              (SELECT array_agg(cb.codigo ORDER BY cb.codigo) FROM codigo_barras cb WHERE cb.produto_id = p.id AND cb.ativo) AS codigos
         FROM produto p
         LEFT JOIN categoria c ON c.id = p.categoria_id
         LEFT JOIN saldo_estoque s ON s.produto_id = p.id
        WHERE p.ativo
        ORDER BY p.codigo_curto`,
    );
    const produtos = linhas.map((l) => {
      const unidade = String(l.unidade);
      return {
        id: l.id as string,
        codigoCurto: l.codigo_curto as number,
        eanLivrinho: eanDoLivrinho(l.codigo_curto as number),
        nome: l.nome as string,
        categoriaNome: (l.categoria_nome as string | null) ?? null,
        unidade,
        fracionavel: ehUnidade(unidade) ? UNIDADES[unidade].fracionavel : false,
        precoCentavos: num(l.preco_centavos),
        codigosBarras: (l.codigos as string[] | null) ?? [],
        esgotado: l.esgotado_manual as boolean,
        saldoMilesimos: num(l.saldo),
        /** Tecla rápida: botão com ícone no caixa, agrupado por categoriaNome; icone null = iniciais. */
        botaoCaixa: l.botao_caixa as boolean,
        icone: (l.icone as string | null) ?? null,
        /** Foto do produto (fotos.ts): '/api/loja/fotos/<id>', o foto_url antigo, ou null. */
        fotoUrl: fotoUrlDaLinha(l.foto_url_tela),
      };
    });
    const contasRecebimento = Object.entries(CONTAS_RECEBIMENTO).map(([codigo, rotulo]) => ({ codigo, rotulo }));
    const formasPagamento = [...FORMAS_PAGAMENTO];
    const novaVersao = createHash('sha256')
      .update(JSON.stringify({ produtos, contasRecebimento, formasPagamento }))
      .digest('hex')
      .slice(0, 16);
    if (versao === novaVersao) return { versao: novaVersao, alterado: false };
    return { versao: novaVersao, alterado: true, geradoEm: new Date().toISOString(), produtos, contasRecebimento, formasPagamento };
  });

  /**
   * Recebe o lote de vendas feitas no caixa (online ou offline). Resposta por venda; ver doc 11 §11.4.
   * `idempotente`: falha no COMMIT aqui é segura para reenviar (o id da venda é a chave), então o handler global
   * mantém o 503 "reenvie" em vez do aviso de resultado incerto.
   */
  app.post('/api/vendas/sincronizar', { config: { idempotente: true } }, async (req) => {
    const usuario = exigir(req, 'venda.registrar');
    const lote = validar(
      z.object({
        dispositivoId: z.uuid(),
        dispositivoNome: z.string().trim().min(1).max(60).optional(),
        vendas: z.array(z.unknown()).min(1).max(MAX_VENDAS_POR_LOTE),
      }),
      req.body,
    );
    // uuid em minúsculas, como o banco devolve (comparação com operacao_recebida.dispositivo_id).
    const ctx: ContextoLote = { dispositivoId: lote.dispositivoId.toLowerCase(), usuario, log: req.log };
    await comRetentativas(req.log, () =>
      banco.query(
        `INSERT INTO dispositivo (id, nome, ultimo_contato_em) VALUES ($1, $2, now())
         ON CONFLICT (id) DO UPDATE SET ultimo_contato_em = now(), nome = coalesce($3, dispositivo.nome)`,
        [ctx.dispositivoId, lote.dispositivoNome ?? 'Caixa', lote.dispositivoNome ?? null],
      ),
    );

    // Em ordem: se o banco ficar indisponível no meio, as anteriores já estão gravadas e o lote responde 503;
    // no reenvio elas voltam como JA_APLICADA.
    // Erro não transitório numa venda: loga e OMITE o resultado dela (o caixa trata ausência como PENDENTE e reenvia);
    // só erro transitório persistente aborta o lote (503).
    const resultados: ResultadoSync[] = [];
    for (const bruto of lote.vendas) {
      try {
        resultados.push(await comRetentativas(req.log, () => sincronizarVenda(banco, bruto, ctx)));
      } catch (erro) {
        if (classificarErroBanco(erro) === 'TRANSITORIO') throw erro;
        const id = (bruto as { id?: unknown } | null)?.id;
        const vendaId = typeof id === 'string' ? limparTexto(id.slice(0, 100)) : null;
        req.log.error(
          { vendaId, dispositivoId: ctx.dispositivoId, codigoPg: codigoPg(erro), err: erro },
          `venda ${vendaId ?? '(sem id)'} do caixa ${ctx.dispositivoId} não processada por erro interno; omitida da resposta (o caixa reenvia)`,
        );
      }
    }
    return { resultados };
  });

  /** Vendas de um dia (fuso da loja, pela data em que ocorreram — T-REL-02) com totais por forma e maquininha. */
  app.get('/api/vendas', async (req) => {
    exigir(req, 'consulta.vendas');
    const { data } = validar(z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD') }), req.query);
    somarDias(data, 0); // recusa datas inexistentes (ErroValorInvalido → 400)
    const filtroDia = `(v.criada_em AT TIME ZONE $2)::date = $1::date`;
    const linhas = await banco.query<LinhaVenda & { quantidade_itens: unknown; formas: string[] | null }>(
      `${SELECT_VENDA.replace(
        'SELECT v.*,',
        `SELECT v.*, (SELECT count(*) FROM item_venda i WHERE i.venda_id = v.id) AS quantidade_itens,
                (SELECT array_agg(DISTINCT p.forma ORDER BY p.forma) FROM pagamento_venda p WHERE p.venda_id = v.id) AS formas,`,
      )}
       WHERE ${filtroDia} ORDER BY v.criada_em, v.id`,
      [data, FUSO_LOJA],
    );
    // Devoluções parciais (Q-015) entram NO DIA EM QUE FORAM FEITAS, descontando da forma/conta original.
    const devolucaoNoDia = `(d.criada_em AT TIME ZONE $2)::date = $1::date`;
    const pagamentos = await banco.query<{ forma: FormaPagamento; conta: string | null; valor: unknown }>(
      `SELECT x.forma, x.conta, sum(x.valor) AS valor
         FROM (SELECT p.forma, p.conta_recebimento AS conta, p.valor_centavos AS valor
                 FROM pagamento_venda p JOIN venda v ON v.id = p.venda_id
                WHERE ${filtroDia} AND v.status = 'CONCLUIDA'
               UNION ALL
               SELECT pd.forma, p.conta_recebimento, -pd.valor_centavos
                 FROM pagamento_devolucao pd
                 JOIN pagamento_venda p ON p.id = pd.pagamento_venda_id
                 JOIN devolucao_venda d ON d.id = pd.devolucao_id
                 JOIN venda v ON v.id = d.venda_id
                WHERE ${devolucaoNoDia} AND v.status = 'CONCLUIDA') x
        GROUP BY x.forma, x.conta
        ORDER BY x.forma, x.conta NULLS FIRST`,
      [data, FUSO_LOJA],
    );
    const [dev] = await banco.query<{ quantidade: unknown; total: unknown }>(
      `SELECT count(*) AS quantidade, coalesce(sum(d.valor_centavos), 0) AS total
         FROM devolucao_venda d JOIN venda v ON v.id = d.venda_id
        WHERE ${devolucaoNoDia} AND v.status = 'CONCLUIDA'`,
      [data, FUSO_LOJA],
    );
    const devolucoes = { quantidade: num(dev?.quantidade), totalCentavos: num(dev?.total) };
    const vendas = linhas.map((l) => ({
      ...cabecalhoVenda(l),
      quantidadeItens: num(l.quantidade_itens),
      formas: l.formas ?? [],
    }));
    const concluidas = vendas.filter((v) => v.status === 'CONCLUIDA');
    const canceladas = vendas.filter((v) => v.status === 'CANCELADA');
    const porForma = Object.fromEntries(FORMAS_PAGAMENTO.map((f) => [f, 0])) as Record<FormaPagamento, number>;
    for (const p of pagamentos) porForma[p.forma] += num(p.valor);
    const soma = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    return {
      data,
      vendas,
      totais: {
        quantidadeVendas: concluidas.length,
        /** Vendas concluídas do dia menos as devoluções feitas no dia. */
        totalCentavos: soma(concluidas.map((v) => v.totalCentavos)) - devolucoes.totalCentavos,
        descontoCentavos: soma(concluidas.map((v) => v.descontoCentavos)),
        trocoCentavos: soma(concluidas.map((v) => v.trocoCentavos)),
        porForma,
        porConta: pagamentos.map((p) => ({ forma: p.forma, contaRecebimento: p.conta, valorCentavos: num(p.valor) })),
        canceladas: { quantidade: canceladas.length, totalCentavos: soma(canceladas.map((v) => v.totalCentavos)) },
        /** Devoluções parciais feitas neste dia (já descontadas do total e das formas). */
        devolucoes,
      },
    };
  });

  app.get('/api/vendas/:id', async (req) => {
    exigir(req, 'consulta.vendas');
    const { id } = validar(parametroId, req.params);
    return buscarVenda(banco, id);
  });

  /**
   * Cancelamento de venda concluída (só online; PROVISÓRIO: Q-015 — prazo e quem pode; hoje `venda.cancelar` = ADMIN).
   * Não apaga: muda o status e gera CANCELAMENTO_VENDA no estoque e ESTORNO_DEBITO no fiado (RN-CAN-04/05).
   */
  app.post('/api/vendas/:id/cancelar', async (req) => {
    const usuario = exigir(req, 'venda.cancelar');
    const { id } = validar(parametroId, req.params);
    const { motivo } = validar(z.object({ motivo: z.string().trim().min(3).max(300) }), req.body);
    await banco.transacao(async (tx) => {
      const [v] = await tx.query<{ status: string; sequencia: unknown; dispositivo_id: string }>(
        'SELECT status, sequencia, dispositivo_id FROM venda WHERE id = $1 FOR UPDATE',
        [id],
      );
      if (!v) throw new ErroHttp(404, 'venda não encontrada');
      if (v.status === 'CANCELADA') throw new ErroHttp(409, 'venda já está cancelada');
      // PROVISÓRIO (Q-015): com devolução parcial, cancelar devolveria de novo o que já voltou (estoque, gaveta).
      const [jaDevolvida] = await tx.query('SELECT 1 FROM devolucao_venda WHERE venda_id = $1 LIMIT 1', [id]);
      if (jaDevolvida) {
        throw new ErroHttp(409, 'esta venda já teve devolução de itens; para desfazer o resto, use "Devolver itens"');
      }
      await tx.query(
        `UPDATE venda SET status = 'CANCELADA', cancelada_em = now(), cancelada_por = $2, motivo_cancelamento = $3
          WHERE id = $1`,
        [id, usuario.id, motivo],
      );
      // Mesma ordem da sincronização (produto_id): transações simultâneas travam saldo_estoque na mesma ordem (sem deadlock).
      const itens = await tx.query<{ produto_id: string; quantidade_milesimos: unknown }>(
        'SELECT produto_id, quantidade_milesimos FROM item_venda WHERE venda_id = $1 ORDER BY produto_id, ordem',
        [id],
      );
      for (const i of itens) {
        await aplicarMovimentacao(tx, {
          produtoId: i.produto_id,
          tipo: 'CANCELAMENTO_VENDA',
          deltaMilesimos: num(i.quantidade_milesimos),
          motivo,
          origemTipo: 'VENDA',
          origemId: id,
          usuarioId: usuario.id,
        });
      }
      // Estorna só o que ainda falta de cada débito (pode já ter havido estorno parcial manual no fiado).
      // Trava os débitos primeiro (mesmo FOR UPDATE da rota de estorno do fiado) e só depois soma os estornos.
      const debitos = await tx.query<{ id: string; cliente_id: string; valor_centavos: unknown }>(
        `SELECT id, cliente_id, valor_centavos FROM lancamento_fiado
          WHERE venda_id = $1 AND tipo = 'DEBITO' ORDER BY id FOR UPDATE`,
        [id],
      );
      for (const d of debitos) {
        const [{ ja = 0 } = {}] = await tx.query<{ ja: unknown }>(
          'SELECT coalesce(sum(valor_centavos), 0) AS ja FROM lancamento_fiado WHERE estorna_id = $1',
          [d.id],
        );
        const restante = num(d.valor_centavos) - num(ja);
        if (restante <= 0) continue;
        await tx.query(
          `INSERT INTO lancamento_fiado (id, cliente_id, tipo, valor_centavos, descricao, venda_id, estorna_id, usuario_id, ocorrido_em)
           VALUES ($1, $2, 'ESTORNO_DEBITO', $3, $4, $5, $6, $7, now())`,
          [uuidv7(), d.cliente_id, restante, `Cancelamento da venda nº ${num(v.sequencia)}: ${motivo}`, id, d.id, usuario.id],
        );
      }
    });
    return buscarVenda(banco, id);
  });

  /**
   * Devolução parcial de itens de venda concluída (PROVISÓRIO: Q-015 — prazo, quem pode e como devolve o dinheiro;
   * hoje `venda.devolver` = ADMIN). Regras de conta em dominio/devolucao.ts. Não apaga nada:
   *  - estoque volta por movimentação DEVOLUCAO (origem = a devolução);
   *  - parte paga no fiado vira ESTORNO_DEBITO do débito da venda;
   *  - parte em dinheiro sai da gaveta da sessão aberta do caixa da venda (se houver; senão fica só registrada);
   *  - Pix/cartão ficam registrados para a loja devolver na maquininha/conta (o sistema não estorna no banco).
   * `id` opcional (gerado na tela): reenviar o mesmo pedido devolve o que já foi gravado (200), sem duplicar.
   */
  app.post('/api/vendas/:id/devolucoes', async (req, reply) => {
    const usuario = exigir(req, 'venda.devolver');
    const vendaId = validar(parametroId, req.params).id.toLowerCase();
    const d = validar(
      z.object({
        id: z.uuid().optional(),
        motivo: z.string().trim().min(3).max(300),
        itens: z
          .array(z.object({ itemId: z.uuid(), quantidadeMilesimos: z.number().int().positive() }))
          .min(1)
          .max(200),
      }),
      req.body,
    );
    const devolucaoId = (d.id ?? uuidv7()).toLowerCase();
    const nova = await banco.transacao(async (tx) => {
      const [v] = await tx.query<{
        status: string;
        sequencia: unknown;
        dispositivo_id: string;
        subtotal_centavos: unknown;
        total_centavos: unknown;
      }>('SELECT status, sequencia, dispositivo_id, subtotal_centavos, total_centavos FROM venda WHERE id = $1 FOR UPDATE', [
        vendaId,
      ]);
      if (!v) throw new ErroHttp(404, 'venda não encontrada');
      const [existente] = await tx.query<{ venda_id: string }>('SELECT venda_id FROM devolucao_venda WHERE id = $1', [devolucaoId]);
      if (existente) {
        if (existente.venda_id !== vendaId) throw new ErroHttp(409, 'já existe outra devolução com este id');
        return false;
      }
      if (v.status !== 'CONCLUIDA') throw new ErroHttp(409, 'venda cancelada não aceita devolução');

      const itensVenda = await tx.query<{
        id: string;
        produto_id: string;
        nome_snapshot: string;
        unidade_snapshot: string;
        quantidade_milesimos: unknown;
        subtotal_centavos: unknown;
        devolvido: unknown;
      }>(
        `SELECT i.id, i.produto_id, i.nome_snapshot, i.unidade_snapshot, i.quantidade_milesimos, i.subtotal_centavos,
                (SELECT coalesce(sum(x.quantidade_milesimos), 0) FROM item_devolucao x WHERE x.item_venda_id = i.id) AS devolvido
           FROM item_venda i WHERE i.venda_id = $1 ORDER BY i.ordem`,
        [vendaId],
      );
      const pagamentosVenda = await tx.query<{ id: string; forma: FormaPagamento; valor_centavos: unknown; devolvido: unknown }>(
        `SELECT p.id, p.forma, p.valor_centavos,
                (SELECT coalesce(sum(x.valor_centavos), 0) FROM pagamento_devolucao x WHERE x.pagamento_venda_id = p.id) AS devolvido
           FROM pagamento_venda p WHERE p.venda_id = $1 ORDER BY p.ordem`,
        [vendaId],
      );
      const calc = calcularDevolucao({
        subtotalVendaCentavos: num(v.subtotal_centavos),
        totalVendaCentavos: num(v.total_centavos),
        itens: itensVenda.map((i) => ({
          itemId: i.id,
          nome: i.nome_snapshot,
          unidade: i.unidade_snapshot,
          quantidadeMilesimos: num(i.quantidade_milesimos),
          subtotalCentavos: num(i.subtotal_centavos),
          devolvidoMilesimos: num(i.devolvido),
        })),
        pagamentos: pagamentosVenda.map((p) => ({
          pagamentoId: p.id,
          forma: p.forma,
          valorCentavos: num(p.valor_centavos),
          devolvidoCentavos: num(p.devolvido),
        })),
        pedido: d.itens.map((i) => ({ itemId: i.itemId.toLowerCase(), quantidadeMilesimos: i.quantidadeMilesimos })),
      });

      const dinheiro = calc.pagamentos.filter((p) => p.forma === 'DINHEIRO').reduce((s, p) => s + p.valorCentavos, 0);
      let sessaoId: string | null = null;
      if (dinheiro > 0) {
        const [s] = await tx.query<{ id: string }>(
          'SELECT id FROM sessao_caixa WHERE dispositivo_id = $1 AND fechada_em IS NULL FOR UPDATE',
          [v.dispositivo_id],
        );
        sessaoId = s?.id ?? null;
      }

      await tx.query(
        `INSERT INTO devolucao_venda (id, venda_id, motivo, valor_centavos, usuario_id, sessao_caixa_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [devolucaoId, vendaId, d.motivo, calc.valorCentavos, usuario.id, sessaoId],
      );
      const porItem = new Map(itensVenda.map((i) => [i.id, i]));
      for (const i of calc.itens) {
        await tx.query(
          `INSERT INTO item_devolucao (id, devolucao_id, item_venda_id, produto_id, quantidade_milesimos, valor_bruto_centavos)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [uuidv7(), devolucaoId, i.itemId, porItem.get(i.itemId)!.produto_id, i.quantidadeMilesimos, i.valorBrutoCentavos],
        );
      }
      for (const p of calc.pagamentos) {
        await tx.query(
          `INSERT INTO pagamento_devolucao (id, devolucao_id, pagamento_venda_id, forma, valor_centavos)
           VALUES ($1, $2, $3, $4, $5)`,
          [uuidv7(), devolucaoId, p.pagamentoId, p.forma, p.valorCentavos],
        );
      }

      // Estoque volta (mesma ordem por produto_id das outras rotas: sem deadlock).
      const voltas = calc.itens
        .map((i) => ({ produtoId: porItem.get(i.itemId)!.produto_id, q: i.quantidadeMilesimos }))
        .sort((a, b) => (a.produtoId < b.produtoId ? -1 : a.produtoId > b.produtoId ? 1 : 0));
      for (const x of voltas) {
        await aplicarMovimentacao(tx, {
          produtoId: x.produtoId,
          tipo: 'DEVOLUCAO',
          deltaMilesimos: x.q,
          motivo: d.motivo,
          origemTipo: 'DEVOLUCAO',
          origemId: devolucaoId,
          usuarioId: usuario.id,
        });
      }

      // Parte do fiado: estorna o débito da venda (só o que ainda resta dele; mesmo FOR UPDATE da rota do fiado).
      let fiado = calc.pagamentos.filter((p) => p.forma === 'FIADO').reduce((s, p) => s + p.valorCentavos, 0);
      if (fiado > 0) {
        const debitos = await tx.query<{ id: string; cliente_id: string; valor_centavos: unknown }>(
          `SELECT id, cliente_id, valor_centavos FROM lancamento_fiado
            WHERE venda_id = $1 AND tipo = 'DEBITO' ORDER BY id FOR UPDATE`,
          [vendaId],
        );
        for (const deb of debitos) {
          if (fiado <= 0) break;
          const [{ ja = 0 } = {}] = await tx.query<{ ja: unknown }>(
            'SELECT coalesce(sum(valor_centavos), 0) AS ja FROM lancamento_fiado WHERE estorna_id = $1',
            [deb.id],
          );
          const valor = Math.min(fiado, num(deb.valor_centavos) - num(ja));
          if (valor <= 0) continue;
          await tx.query(
            `INSERT INTO lancamento_fiado (id, cliente_id, tipo, valor_centavos, descricao, venda_id, estorna_id, usuario_id, ocorrido_em)
             VALUES ($1, $2, 'ESTORNO_DEBITO', $3, $4, $5, $6, $7, now())`,
            [uuidv7(), deb.cliente_id, valor, `Devolução na venda nº ${num(v.sequencia)}: ${d.motivo}`, vendaId, deb.id, usuario.id],
          );
          fiado -= valor;
        }
        if (fiado > 0 && debitos.length > 0) {
          throw new ErroHttp(409, 'o débito desta venda no fiado já foi estornado; confira o extrato do cliente antes de devolver');
        }
      }
      return true;
    });
    return reply.status(nova ? 201 : 200).send(await buscarVenda(banco, vendaId));
  });
}
