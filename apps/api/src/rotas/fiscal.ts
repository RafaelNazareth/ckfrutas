import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  AMBIENTES_FISCAIS,
  cancelamentoForaDoPrazo,
  centavosParaCsv,
  checklistFiscal,
  dadosFiscaisEfetivos,
  dataLocal,
  ehCrt,
  ErroValorInvalido,
  exigirPodeEmitir,
  faltandoDadosFiscais,
  formatarDocumento,
  FUSO_LOJA,
  gerarCsv,
  montarPedidoNota,
  normalizarDadosFiscais,
  normalizarDocumentoConsumidor,
  podeCancelarNota,
  produtosSemDadosFiscais,
  ROTULO_AMBIENTE,
  ROTULO_STATUS_NOTA,
  STATUS_NOTA,
  validarConfiguracaoFiscal,
  validarJustificativaCancelamento,
  validarMes,
  validarPeriodo,
  type AmbienteFiscal,
  type ConfiguracaoFiscal,
  type Crt,
  type DadosFiscais,
  type DocumentoConsumidor,
  type FormaPagamento,
  type PedidoNota,
  type StatusNota,
} from '@frutas/dominio';
import { ErroHttp, exigir, parametroId, validar } from '../http.ts';
import { iso, num, type Banco, type Executor } from '../banco.ts';
import { uuidv7 } from '../util.ts';
import { segredosFiscaisConfigurados, type EmissorFiscal, type ResultadoEmissao } from '../fiscal/emissor.ts';
import { gerarZip, type ArquivoZip } from '../fiscal/zip.ts';

/**
 * NFC-e (Fase 3 item H; doc 31). Hoje em MODO DE TESTE (FISCAL_EMISSOR=teste): nota simulada, SEM VALOR FISCAL.
 *
 * Emitir nunca mexe na venda: a venda já está gravada; a nota é um registro à parte (nota_fiscal). Se o emissor
 * falhar ou não responder, a nota fica PENDENTE (ou REJEITADA) e pode ser emitida de novo depois, com o mesmo número.
 * Permissões: fiscal.configurar (ADMIN), fiscal.emitir (ADMIN, OPERADOR), fiscal.consultar (ADMIN, CONSULTA),
 * fiscal.cancelar (ADMIN). Todas PROVISÓRIAS (dominio/permissoes.ts).
 */

// ---------------------------------------------------------------- configuração

interface LinhaConfig {
  ambiente: AmbienteFiscal;
  cnpj: string | null;
  inscricao_estadual: string | null;
  razao_social: string | null;
  crt: unknown;
  serie: unknown;
  proximo_numero: unknown;
  proximo_numero_teste: unknown;
  csc_id: string | null;
  atualizada_em: unknown;
  atualizada_por_nome: string | null;
}

async function lerConfig(db: Executor, travar = false) {
  // A linha única nasce na primeira leitura (fora da migração: ver 011_fiscal_nfce.sql).
  await db.query('INSERT INTO fiscal_configuracao (id) VALUES (1) ON CONFLICT (id) DO NOTHING');
  const [l] = await db.query<LinhaConfig>(
    `SELECT f.*, u.nome AS atualizada_por_nome FROM fiscal_configuracao f LEFT JOIN usuario u ON u.id = f.atualizada_por
      WHERE f.id = 1${travar ? ' FOR UPDATE OF f' : ''}`,
  );
  const crt = l!.crt === null ? null : num(l!.crt);
  const config: ConfiguracaoFiscal = {
    ambiente: l!.ambiente,
    cnpj: l!.cnpj,
    inscricaoEstadual: l!.inscricao_estadual,
    razaoSocial: l!.razao_social,
    crt: ehCrt(crt) ? crt : null,
    serie: num(l!.serie),
    proximoNumero: num(l!.proximo_numero),
    cscId: l!.csc_id,
  };
  return {
    config,
    proximoNumeroTeste: num(l!.proximo_numero_teste),
    atualizadaEm: iso(l!.atualizada_em),
    atualizadaPorNome: l!.atualizada_por_nome,
  };
}

/** Ambiente em que a próxima nota sai de fato: com o emissor simulado é sempre TESTE. */
function ambienteEfetivo(emissor: EmissorFiscal, config: ConfiguracaoFiscal): AmbienteFiscal {
  return emissor.simulado ? 'TESTE' : config.ambiente;
}

// ---------------------------------------------------------------- dados fiscais

const COLUNAS_FISCAIS = (a: string, p: string) =>
  `${a}.ncm AS ${p}ncm, ${a}.cfop AS ${p}cfop, ${a}.situacao_tributaria AS ${p}st, ${a}.origem AS ${p}origem`;

function fiscalDaLinha(l: Record<string, unknown>, p: string): DadosFiscais {
  return {
    ncm: (l[`${p}ncm`] as string | null) ?? null,
    cfop: (l[`${p}cfop`] as string | null) ?? null,
    situacaoTributaria: (l[`${p}st`] as string | null) ?? null,
    origem: l[`${p}origem`] === null || l[`${p}origem`] === undefined ? null : num(l[`${p}origem`]),
  };
}

const esquemaDadosFiscais = z.object({
  ncm: z.string().max(20).nullable().optional(),
  cfop: z.string().max(10).nullable().optional(),
  situacaoTributaria: z.string().max(10).nullable().optional(),
  origem: z.number().int().nullable().optional(),
});

async function produtosIncompletos(db: Executor, crt: Crt | null) {
  const linhas = await db.query<Record<string, unknown>>(
    `SELECT p.id, p.nome, p.codigo_curto, ${COLUNAS_FISCAIS('fp', 'p_')}, ${COLUNAS_FISCAIS('fc', 'c_')}
       FROM produto p
       LEFT JOIN fiscal_produto fp ON fp.produto_id = p.id
       LEFT JOIN fiscal_categoria fc ON fc.categoria_id = p.categoria_id
      WHERE p.ativo
      ORDER BY p.codigo_curto`,
  );
  return produtosSemDadosFiscais(
    linhas.map((l) => ({
      id: l.id as string,
      nome: l.nome as string,
      codigoCurto: l.codigo_curto === null ? null : num(l.codigo_curto),
      fiscal: dadosFiscaisEfetivos(fiscalDaLinha(l, 'p_'), fiscalDaLinha(l, 'c_')),
    })),
    crt,
  );
}

// ---------------------------------------------------------------- notas

interface LinhaNota {
  id: string;
  venda_id: string;
  ambiente: AmbienteFiscal;
  emissor: string;
  serie: unknown;
  numero: unknown;
  status: StatusNota;
  documento_consumidor: string | null;
  total_centavos: unknown;
  pedido: unknown;
  chave: string | null;
  protocolo: string | null;
  url_qrcode: string | null;
  url_consulta: string | null;
  xml: string | null;
  xml_cancelamento: string | null;
  codigo_retorno: string | null;
  mensagem: string | null;
  tentativas: unknown;
  criada_em: unknown;
  autorizada_em: unknown;
  atualizada_em: unknown;
  cancelada_em: unknown;
  justificativa_cancelamento: string | null;
  protocolo_cancelamento: string | null;
  venda_sequencia: unknown;
  venda_status: string;
  venda_criada_em: unknown;
  criada_por_nome: string | null;
  cancelada_por_nome: string | null;
}

const SELECT_NOTA = `
  SELECT n.*, v.sequencia AS venda_sequencia, v.status AS venda_status, v.criada_em AS venda_criada_em,
         uc.nome AS criada_por_nome, ux.nome AS cancelada_por_nome
    FROM nota_fiscal n
    JOIN venda v ON v.id = n.venda_id
    LEFT JOIN usuario uc ON uc.id = n.criada_por
    LEFT JOIN usuario ux ON ux.id = n.cancelada_por`;

function documentoDaLinha(t: string | null): DocumentoConsumidor | null {
  if (!t) return null;
  return { tipo: t.length === 11 ? 'CPF' : 'CNPJ', numero: t };
}

function resumoNota(l: LinhaNota) {
  const doc = documentoDaLinha(l.documento_consumidor);
  return {
    id: l.id,
    vendaId: l.venda_id,
    vendaNumero: num(l.venda_sequencia),
    vendaCancelada: l.venda_status === 'CANCELADA',
    vendaEm: iso(l.venda_criada_em),
    ambiente: l.ambiente,
    semValorFiscal: l.ambiente !== 'PRODUCAO',
    emissor: l.emissor,
    serie: num(l.serie),
    numero: num(l.numero),
    status: l.status,
    statusRotulo: ROTULO_STATUS_NOTA[l.status],
    consumidor: doc ? formatarDocumento(doc) : null,
    totalCentavos: num(l.total_centavos),
    chave: l.chave,
    protocolo: l.protocolo,
    codigoRetorno: l.codigo_retorno,
    mensagem: l.mensagem,
    tentativas: num(l.tentativas),
    criadaEm: iso(l.criada_em),
    criadaPorNome: l.criada_por_nome,
    autorizadaEm: l.autorizada_em === null ? null : iso(l.autorizada_em),
    atualizadaEm: iso(l.atualizada_em),
    canceladaEm: l.cancelada_em === null ? null : iso(l.cancelada_em),
    canceladaPorNome: l.cancelada_por_nome,
    justificativaCancelamento: l.justificativa_cancelamento,
    /** Aviso: passou o prazo de cancelamento da SEFAZ (PROVISÓRIO, Q-FIS-06). */
    cancelamentoForaDoPrazo: l.status === 'AUTORIZADA' && l.autorizada_em !== null ? cancelamentoForaDoPrazo(iso(l.autorizada_em)) : false,
  };
}

async function buscarNota(db: Executor, id: string) {
  const [l] = await db.query<LinhaNota>(`${SELECT_NOTA} WHERE n.id = $1`, [id]);
  if (!l) throw new ErroHttp(404, 'nota não encontrada');
  const { config } = await lerConfig(db);
  return {
    ...resumoNota(l),
    /** Conteúdo do QR Code do DANFE (no teste, um texto "SEM VALOR FISCAL"). */
    qrCode: l.url_qrcode,
    urlConsulta: l.url_consulta,
    pedido: l.pedido as PedidoNota,
    emitente: { razaoSocial: config.razaoSocial, cnpj: config.cnpj, inscricaoEstadual: config.inscricaoEstadual },
    temXml: l.xml !== null,
  };
}

// ---------------------------------------------------------------- emissão

interface Preparo {
  notaId: string;
  pedido: PedidoNota;
  ambiente: AmbienteFiscal;
  serie: number;
  numero: number;
  jaTentada: boolean;
  config: ConfiguracaoFiscal;
}

/** Passo 1 (transação): confere a venda, monta o pedido e reserva a nota PENDENTE (com número). */
async function prepararEmissao(
  tx: Executor,
  emissor: EmissorFiscal,
  vendaId: string,
  consumidor: DocumentoConsumidor | null,
  usuarioId: string,
): Promise<Preparo> {
  const [v] = await tx.query<{ status: string; total_centavos: unknown; desconto_centavos: unknown }>(
    'SELECT status, total_centavos, desconto_centavos FROM venda WHERE id = $1 FOR UPDATE',
    [vendaId],
  );
  if (!v) throw new ErroHttp(404, 'venda não encontrada (se foi feita sem internet, ainda não chegou ao servidor: tente depois)');
  const { config, proximoNumeroTeste } = await lerConfig(tx, true);
  const ambiente = ambienteEfetivo(emissor, config);

  if (!emissor.simulado) {
    if (config.ambiente === 'TESTE') {
      throw new ErroValorInvalido('emissor de verdade configurado, mas o ambiente está em TESTE: escolha homologação ou produção');
    }
    const pendentes = checklistFiscal({
      config,
      emissorSimulado: false,
      ...segredosFiscaisConfigurados(),
      produtosSemDadosFiscais: 0, // conferido item a item abaixo
    }).filter((i) => !i.ok);
    if (pendentes.length) throw new ErroValorInvalido(`configuração fiscal incompleta: ${pendentes.map((i) => i.texto).join(', ')}`);
  }

  const itens = await tx.query<Record<string, unknown>>(
    `SELECT i.produto_id, i.codigo_curto_snapshot, i.nome_snapshot, i.unidade_snapshot, i.quantidade_milesimos,
            i.preco_unitario_centavos, i.subtotal_centavos, ${COLUNAS_FISCAIS('fp', 'p_')}, ${COLUNAS_FISCAIS('fc', 'c_')}
       FROM item_venda i
       JOIN produto p ON p.id = i.produto_id
       LEFT JOIN fiscal_produto fp ON fp.produto_id = p.id
       LEFT JOIN fiscal_categoria fc ON fc.categoria_id = p.categoria_id
      WHERE i.venda_id = $1 ORDER BY i.ordem`,
    [vendaId],
  );
  const pagamentos = await tx.query<{ forma: FormaPagamento; valor_centavos: unknown; recebido_centavos: unknown }>(
    'SELECT forma, valor_centavos, recebido_centavos FROM pagamento_venda WHERE venda_id = $1 ORDER BY ordem',
    [vendaId],
  );
  const notas = await tx.query<{ id: string; status: StatusNota; ambiente: AmbienteFiscal; numero: unknown; serie: unknown; tentativas: unknown }>(
    'SELECT id, status, ambiente, numero, serie, tentativas FROM nota_fiscal WHERE venda_id = $1 ORDER BY criada_em',
    [vendaId],
  );

  const venda = {
    id: vendaId,
    status: v.status,
    totalCentavos: num(v.total_centavos),
    descontoCentavos: num(v.desconto_centavos),
    quantidadeItens: itens.length,
    itens: itens.map((i) => ({
      produtoId: i.produto_id as string,
      codigoCurto: i.codigo_curto_snapshot === null ? null : num(i.codigo_curto_snapshot),
      nome: i.nome_snapshot as string,
      unidade: i.unidade_snapshot as string,
      quantidadeMilesimos: num(i.quantidade_milesimos),
      precoUnitarioCentavos: num(i.preco_unitario_centavos),
      subtotalCentavos: num(i.subtotal_centavos),
      fiscal: dadosFiscaisEfetivos(fiscalDaLinha(i, 'p_'), fiscalDaLinha(i, 'c_')),
    })),
    pagamentos: pagamentos.map((p) => ({
      forma: p.forma,
      valorCentavos: num(p.valor_centavos),
      recebidoCentavos: p.recebido_centavos === null ? null : num(p.recebido_centavos),
    })),
  };
  exigirPodeEmitir(venda, notas.map((n) => ({ status: n.status, ambiente: n.ambiente, numero: num(n.numero) })), ambiente);
  const pedido = montarPedidoNota(venda, consumidor, config.crt);
  if (!emissor.simulado && pedido.pendencias.length) {
    const lista = pedido.pendencias.map((p) => `${p.descricao} (${p.faltando.join(', ')})`).join('; ');
    throw new ErroValorInvalido(`produtos sem dados fiscais: ${lista}`);
  }

  // Tentativa anterior (rejeitada ou sem resposta) neste ambiente: reaproveita a linha e o número.
  const anterior = notas.find((n) => n.ambiente === ambiente && (n.status === 'PENDENTE' || n.status === 'REJEITADA'));
  if (anterior) {
    await tx.query(
      `UPDATE nota_fiscal SET status = 'PENDENTE', pedido = $2, documento_consumidor = $3, total_centavos = $4, atualizada_em = now()
        WHERE id = $1`,
      [anterior.id, JSON.stringify(pedido), consumidor?.numero ?? null, pedido.totalCentavos],
    );
    return {
      notaId: anterior.id,
      pedido,
      ambiente,
      serie: num(anterior.serie),
      numero: num(anterior.numero),
      jaTentada: anterior.status === 'PENDENTE' && num(anterior.tentativas) > 0,
      config,
    };
  }

  const numero = ambiente === 'TESTE' ? proximoNumeroTeste : config.proximoNumero;
  await tx.query(
    ambiente === 'TESTE'
      ? 'UPDATE fiscal_configuracao SET proximo_numero_teste = proximo_numero_teste + 1 WHERE id = 1'
      : 'UPDATE fiscal_configuracao SET proximo_numero = proximo_numero + 1 WHERE id = 1',
  );
  const notaId = uuidv7();
  await tx.query(
    `INSERT INTO nota_fiscal (id, venda_id, ambiente, emissor, serie, numero, status, documento_consumidor, total_centavos, pedido, criada_por)
     VALUES ($1, $2, $3, $4, $5, $6, 'PENDENTE', $7, $8, $9, $10)`,
    [notaId, vendaId, ambiente, emissor.nome, config.serie, numero, consumidor?.numero ?? null, pedido.totalCentavos, JSON.stringify(pedido), usuarioId],
  );
  return { notaId, pedido, ambiente, serie: config.serie, numero, jaTentada: false, config };
}

/** Passo 2 (fora da transação): chama o emissor e grava o resultado. Falha do emissor = nota PENDENTE. */
async function emitirNota(
  banco: Banco,
  emissor: EmissorFiscal,
  log: { error: (o: object, m: string) => void },
  vendaId: string,
  consumidor: DocumentoConsumidor | null,
  usuarioId: string,
) {
  const p = await banco.transacao((tx) => prepararEmissao(tx, emissor, vendaId, consumidor, usuarioId));
  let r: ResultadoEmissao | null = null;
  try {
    if (p.jaTentada) r = await emissor.consultar(p.notaId);
    if (!r || r.status === 'REJEITADA') {
      r = await emissor.emitir(p.pedido, {
        referencia: p.notaId,
        ambiente: p.ambiente,
        serie: p.serie,
        numero: p.numero,
        emitidaEm: new Date(),
        emitente: { cnpj: p.config.cnpj, inscricaoEstadual: p.config.inscricaoEstadual, razaoSocial: p.config.razaoSocial, crt: p.config.crt },
        cscId: p.config.cscId,
      });
    }
  } catch (erro) {
    log.error({ err: erro, notaId: p.notaId, vendaId }, 'emissor fiscal não respondeu; nota fica PENDENTE');
    r = { status: 'PENDENTE', mensagem: 'O emissor não respondeu. A venda está garantida; emita a nota de novo mais tarde.' };
  }

  if (r.status === 'AUTORIZADA' || r.status === 'CONTINGENCIA') {
    await banco.query(
      `UPDATE nota_fiscal SET status = $2, chave = $3, protocolo = $4, xml = $5, url_qrcode = $6, url_consulta = $7,
              autorizada_em = $8, mensagem = $9, codigo_retorno = NULL, tentativas = tentativas + 1, atualizada_em = now()
        WHERE id = $1 AND status = 'PENDENTE'`,
      [p.notaId, r.status, r.chave, r.protocolo, r.xml, r.qrCode, r.urlConsulta, r.autorizadaEm?.toISOString() ?? null, r.mensagem],
    );
  } else {
    await banco.query(
      `UPDATE nota_fiscal SET status = $2, codigo_retorno = $3, mensagem = $4, tentativas = tentativas + 1, atualizada_em = now()
        WHERE id = $1 AND status = 'PENDENTE'`,
      [p.notaId, r.status, r.status === 'REJEITADA' ? r.codigo : null, r.mensagem],
    );
  }
  return buscarNota(banco, p.notaId);
}

// ---------------------------------------------------------------- período / exportação

const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const noPeriodo = (coluna: string) =>
  `${coluna} >= ($1::date::timestamp AT TIME ZONE $3) AND ${coluna} < (($2::date + 1)::timestamp AT TIME ZONE $3)`;

function lerPeriodo(query: unknown) {
  const q = validar(z.object({ de: data.optional(), ate: data.optional() }).passthrough(), query);
  const ate = q.ate ?? dataLocal(new Date());
  const de = q.de ?? `${ate.slice(0, 8)}01`;
  validarPeriodo({ de, ate });
  return { de, ate };
}

function enviarArquivo(reply: FastifyReply, nome: string, tipo: string, conteudo: string | Uint8Array) {
  return reply
    .header('content-type', tipo)
    .header('content-disposition', `attachment; filename="${nome}"`)
    .header('cache-control', 'no-store')
    .send(typeof conteudo === 'string' ? conteudo : Buffer.from(conteudo.buffer, conteudo.byteOffset, conteudo.byteLength));
}

async function notasDoMes(db: Executor, mes: string) {
  const { de, ate } = validarMes(mes);
  return db.query<LinhaNota>(`${SELECT_NOTA} WHERE ${noPeriodo('n.criada_em')} ORDER BY n.ambiente, n.serie, n.numero`, [de, ate, FUSO_LOJA]);
}

function csvNotas(linhas: readonly LinhaNota[]): string {
  return gerarCsv([
    ['Ambiente', 'Série', 'Número', 'Status', 'Chave de acesso', 'Protocolo', 'Emitida em', 'Venda nº', 'Venda em', 'CPF/CNPJ', 'Total (R$)', 'Cancelada em', 'Justificativa do cancelamento', 'Mensagem'],
    ...linhas.map((l) => {
      const r = resumoNota(l);
      return [
        ROTULO_AMBIENTE[r.ambiente],
        { numero: String(r.serie) },
        { numero: String(r.numero) },
        r.statusRotulo,
        r.chave ?? '',
        r.protocolo ?? '',
        r.autorizadaEm ? dataLocal(r.autorizadaEm) : dataLocal(r.criadaEm),
        { numero: String(r.vendaNumero) },
        dataLocal(r.vendaEm),
        r.consumidor ?? '',
        { numero: centavosParaCsv(r.totalCentavos) },
        r.canceladaEm ? dataLocal(r.canceladaEm) : '',
        r.justificativaCancelamento ?? '',
        r.mensagem ?? '',
      ];
    }),
  ]);
}

// ---------------------------------------------------------------- rotas

export async function rotasFiscal(app: FastifyInstance): Promise<void> {
  const { banco } = app;
  const emissor = app.emissorFiscal;

  /** Configuração da loja + checklist do que falta para emitir de verdade (doc 31). */
  app.get('/api/fiscal/configuracao', async (req) => {
    exigir(req, 'fiscal.configurar');
    const c = await lerConfig(banco);
    const incompletos = await produtosIncompletos(banco, c.config.crt);
    const segredos = segredosFiscaisConfigurados();
    return {
      ...c.config,
      ambienteEfetivo: ambienteEfetivo(emissor, c.config),
      emissor: { nome: emissor.nome, simulado: emissor.simulado },
      ...segredos,
      checklist: checklistFiscal({ config: c.config, emissorSimulado: emissor.simulado, ...segredos, produtosSemDadosFiscais: incompletos.length }),
      produtosSemDadosFiscais: incompletos,
      atualizadaEm: c.atualizadaEm,
      atualizadaPorNome: c.atualizadaPorNome,
    };
  });

  app.put('/api/fiscal/configuracao', async (req) => {
    const usuario = exigir(req, 'fiscal.configurar');
    const corpo = validar(
      z.object({
        ambiente: z.enum(AMBIENTES_FISCAIS),
        cnpj: z.string().max(30).nullable(),
        inscricaoEstadual: z.string().max(30).nullable(),
        razaoSocial: z.string().max(200).nullable(),
        crt: z.number().int().nullable(),
        serie: z.number().int(),
        proximoNumero: z.number().int(),
        cscId: z.string().max(20).nullable(),
      }),
      req.body,
    );
    const c = validarConfiguracaoFiscal({ ...corpo, crt: corpo.crt as Crt | null });
    await banco.transacao(async (tx) => {
      await lerConfig(tx, true);
      if (c.ambiente !== 'TESTE') {
        const [{ maior = null } = {}] = await tx.query<{ maior: unknown }>(
          'SELECT max(numero) AS maior FROM nota_fiscal WHERE ambiente = $1 AND serie = $2',
          [c.ambiente, c.serie],
        );
        if (maior !== null && c.proximoNumero <= num(maior)) {
          throw new ErroValorInvalido(`o número ${num(maior)} já foi usado nesta série: o próximo precisa ser maior`);
        }
      }
      await tx.query(
        `UPDATE fiscal_configuracao SET ambiente = $1, cnpj = $2, inscricao_estadual = $3, razao_social = $4, crt = $5, serie = $6,
                proximo_numero = $7, csc_id = $8, atualizada_em = now(), atualizada_por = $9
          WHERE id = 1`,
        [c.ambiente, c.cnpj, c.inscricaoEstadual, c.razaoSocial, c.crt, c.serie, c.proximoNumero, c.cscId, usuario.id],
      );
    });
    return { ok: true };
  });

  /** Categorias com os dados fiscais (base para os produtos). */
  app.get('/api/fiscal/categorias', async (req) => {
    exigir(req, 'consulta.catalogo');
    const linhas = await banco.query<Record<string, unknown>>(
      `SELECT c.id, c.nome, ${COLUNAS_FISCAIS('fc', 'c_')}
         FROM categoria c LEFT JOIN fiscal_categoria fc ON fc.categoria_id = c.id
        ORDER BY c.ordem, c.nome`,
    );
    return linhas.map((l) => ({ id: l.id as string, nome: l.nome as string, fiscal: fiscalDaLinha(l, 'c_') }));
  });

  app.put('/api/fiscal/categorias/:id', async (req) => {
    const usuario = exigir(req, 'fiscal.configurar');
    const { id } = validar(parametroId, req.params);
    const { config } = await lerConfig(banco);
    const d = normalizarDadosFiscais(validar(esquemaDadosFiscais, req.body), config.crt);
    const [cat] = await banco.query('SELECT id FROM categoria WHERE id = $1', [id]);
    if (!cat) throw new ErroHttp(404, 'categoria não encontrada');
    await banco.query(
      `INSERT INTO fiscal_categoria (categoria_id, ncm, cfop, situacao_tributaria, origem, atualizada_por) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (categoria_id) DO UPDATE SET ncm = $2, cfop = $3, situacao_tributaria = $4, origem = $5, atualizada_em = now(), atualizada_por = $6`,
      [id, d.ncm, d.cfop, d.situacaoTributaria, d.origem, usuario.id],
    );
    return { id, fiscal: d };
  });

  /** Dados fiscais do produto: os próprios, os da categoria e o que vale (produto sobrescreve a categoria). */
  app.get('/api/fiscal/produtos/:id', async (req) => {
    exigir(req, 'consulta.catalogo');
    const { id } = validar(parametroId, req.params);
    const [l] = await banco.query<Record<string, unknown>>(
      `SELECT p.id, c.id AS categoria_id, c.nome AS categoria_nome, ${COLUNAS_FISCAIS('fp', 'p_')}, ${COLUNAS_FISCAIS('fc', 'c_')}
         FROM produto p
         LEFT JOIN categoria c ON c.id = p.categoria_id
         LEFT JOIN fiscal_produto fp ON fp.produto_id = p.id
         LEFT JOIN fiscal_categoria fc ON fc.categoria_id = p.categoria_id
        WHERE p.id = $1`,
      [id],
    );
    if (!l) throw new ErroHttp(404, 'produto não encontrado');
    const { config } = await lerConfig(banco);
    const produto = fiscalDaLinha(l, 'p_');
    const categoria = l.categoria_id ? { id: l.categoria_id as string, nome: l.categoria_nome as string, fiscal: fiscalDaLinha(l, 'c_') } : null;
    const efetivo = dadosFiscaisEfetivos(produto, categoria?.fiscal ?? null);
    return { produto, categoria, efetivo, faltando: faltandoDadosFiscais(efetivo, config.crt) };
  });

  app.put('/api/fiscal/produtos/:id', async (req) => {
    const usuario = exigir(req, 'fiscal.configurar');
    const { id } = validar(parametroId, req.params);
    const { config } = await lerConfig(banco);
    const d = normalizarDadosFiscais(validar(esquemaDadosFiscais, req.body), config.crt);
    const [p] = await banco.query('SELECT id FROM produto WHERE id = $1', [id]);
    if (!p) throw new ErroHttp(404, 'produto não encontrado');
    await banco.query(
      `INSERT INTO fiscal_produto (produto_id, ncm, cfop, situacao_tributaria, origem, atualizada_por) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (produto_id) DO UPDATE SET ncm = $2, cfop = $3, situacao_tributaria = $4, origem = $5, atualizada_em = now(), atualizada_por = $6`,
      [id, d.ncm, d.cfop, d.situacaoTributaria, d.origem, usuario.id],
    );
    return { id, fiscal: d };
  });

  /**
   * Emite a NFC-e de uma venda (caixa, logo depois de concluir; ou a retaguarda, depois). Resposta 200 com a nota
   * em qualquer situação (AUTORIZADA, REJEITADA ou PENDENTE): quem chamou mostra o status.
   */
  app.post('/api/fiscal/notas', async (req) => {
    const usuario = exigir(req, 'fiscal.emitir');
    const corpo = validar(z.object({ vendaId: z.uuid(), documento: z.string().max(30).nullable().optional() }), req.body);
    const consumidor = normalizarDocumentoConsumidor(corpo.documento);
    return emitirNota(banco, emissor, req.log, corpo.vendaId.toLowerCase(), consumidor, usuario.id);
  });

  /** Tenta de novo uma nota REJEITADA ou PENDENTE (mesmo número). Sem `documento` no corpo, mantém o da tentativa anterior. */
  app.post('/api/fiscal/notas/:id/reemitir', async (req) => {
    const usuario = exigir(req, 'fiscal.emitir');
    const { id } = validar(parametroId, req.params);
    const corpo = validar(z.object({ documento: z.string().max(30).nullable().optional() }).optional(), req.body);
    const [n] = await banco.query<{ venda_id: string; status: StatusNota; documento_consumidor: string | null }>(
      'SELECT venda_id, status, documento_consumidor FROM nota_fiscal WHERE id = $1',
      [id],
    );
    if (!n) throw new ErroHttp(404, 'nota não encontrada');
    if (n.status !== 'REJEITADA' && n.status !== 'PENDENTE') throw new ErroHttp(409, `nota ${ROTULO_STATUS_NOTA[n.status].toLowerCase()} não é reemitida`);
    const consumidor = corpo?.documento === undefined ? documentoDaLinha(n.documento_consumidor) : normalizarDocumentoConsumidor(corpo.documento);
    return emitirNota(banco, emissor, req.log, n.venda_id, consumidor, usuario.id);
  });

  /** Notas do período (pela data de emissão, fuso da loja), com totais por status e alertas. */
  app.get('/api/fiscal/notas', async (req) => {
    exigir(req, 'fiscal.consultar');
    const periodo = lerPeriodo(req.query);
    const { status } = validar(z.object({ status: z.enum(STATUS_NOTA).optional() }).passthrough(), req.query);
    const linhas = await banco.query<LinhaNota>(
      `${SELECT_NOTA} WHERE ${noPeriodo('n.criada_em')} ${status ? 'AND n.status = $4' : ''} ORDER BY n.criada_em DESC, n.numero DESC`,
      status ? [periodo.de, periodo.ate, FUSO_LOJA, status] : [periodo.de, periodo.ate, FUSO_LOJA],
    );
    const notas = linhas.map(resumoNota);
    const porStatus = Object.fromEntries(STATUS_NOTA.map((s) => [s, 0])) as Record<StatusNota, number>;
    for (const n of notas) porStatus[n.status] += 1;
    const { config } = await lerConfig(banco);
    return {
      periodo,
      modoTeste: emissor.simulado,
      ambienteEfetivo: ambienteEfetivo(emissor, config),
      notas,
      porStatus,
      /** Nota autorizada de venda que foi cancelada depois: precisa cancelar a nota também. */
      autorizadasDeVendaCancelada: notas.filter((n) => n.status === 'AUTORIZADA' && n.vendaCancelada).length,
    };
  });

  /** Vendas concluídas do período ainda sem nota emitida no ambiente atual (para emitir depois). */
  app.get('/api/fiscal/vendas-sem-nota', async (req) => {
    exigir(req, 'fiscal.consultar');
    const periodo = lerPeriodo(req.query);
    const { config } = await lerConfig(banco);
    const ambiente = ambienteEfetivo(emissor, config);
    const linhas = await banco.query<Record<string, unknown>>(
      `SELECT v.id, v.sequencia, v.criada_em, v.total_centavos, n.id AS nota_id, n.status AS nota_status, n.mensagem AS nota_mensagem
         FROM venda v
         LEFT JOIN nota_fiscal n ON n.venda_id = v.id AND n.ambiente = $4 AND n.status IN ('PENDENTE','REJEITADA')
        WHERE v.status = 'CONCLUIDA' AND v.total_centavos > 0 AND ${noPeriodo('v.criada_em')}
          AND NOT EXISTS (SELECT 1 FROM nota_fiscal x WHERE x.venda_id = v.id AND x.ambiente = $4 AND x.status IN ('AUTORIZADA','CONTINGENCIA'))
        ORDER BY v.criada_em DESC
        LIMIT 500`,
      [periodo.de, periodo.ate, FUSO_LOJA, ambiente],
    );
    return {
      periodo,
      ambiente,
      vendas: linhas.map((l) => ({
        vendaId: l.id as string,
        vendaNumero: num(l.sequencia),
        vendaEm: iso(l.criada_em),
        totalCentavos: num(l.total_centavos),
        notaId: (l.nota_id as string | null) ?? null,
        notaStatus: (l.nota_status as StatusNota | null) ?? null,
        notaMensagem: (l.nota_mensagem as string | null) ?? null,
      })),
    };
  });

  app.get('/api/fiscal/notas/:id', async (req) => {
    exigir(req, 'fiscal.consultar');
    const { id } = validar(parametroId, req.params);
    return buscarNota(banco, id);
  });

  /** Cancela nota AUTORIZADA (justificativa de 15 a 255 caracteres). Não mexe na venda (essa se cancela em Vendas). */
  app.post('/api/fiscal/notas/:id/cancelar', async (req) => {
    const usuario = exigir(req, 'fiscal.cancelar');
    const { id } = validar(parametroId, req.params);
    const { justificativa: bruta } = validar(z.object({ justificativa: z.string().max(400) }), req.body);
    const justificativa = validarJustificativaCancelamento(bruta);
    const [n] = await banco.query<{ status: StatusNota; chave: string | null; ambiente: AmbienteFiscal; emissor: string }>(
      'SELECT status, chave, ambiente, emissor FROM nota_fiscal WHERE id = $1',
      [id],
    );
    if (!n) throw new ErroHttp(404, 'nota não encontrada');
    if (!podeCancelarNota(n.status)) throw new ErroHttp(409, `só nota autorizada pode ser cancelada (esta está ${ROTULO_STATUS_NOTA[n.status].toLowerCase()})`);
    let protocolo: string | null = null;
    let xml: string | null = null;
    if (n.emissor === emissor.nome) {
      const r = await emissor.cancelar({ referencia: id, chave: n.chave!, justificativa });
      if (!r.ok) throw new ErroHttp(422, `a SEFAZ/emissor recusou o cancelamento: ${r.mensagem}`);
      protocolo = r.protocolo;
      xml = r.xml;
    } else if (n.ambiente !== 'TESTE') {
      throw new ErroHttp(409, `nota emitida por outro emissor (${n.emissor}): cancele pelo painel do provedor`);
    }
    // Nota de teste de um emissor antigo: só marca como cancelada (nunca teve valor fiscal).
    const [ok] = await banco.query<{ id: string }>(
      `UPDATE nota_fiscal SET status = 'CANCELADA', cancelada_em = now(), cancelada_por = $2, justificativa_cancelamento = $3,
              protocolo_cancelamento = $4, xml_cancelamento = $5, atualizada_em = now()
        WHERE id = $1 AND status = 'AUTORIZADA' RETURNING id`,
      [id, usuario.id, justificativa, protocolo, xml],
    );
    if (!ok) throw new ErroHttp(409, 'a nota mudou enquanto cancelava; confira a lista');
    return buscarNota(banco, id);
  });

  app.get('/api/fiscal/notas/:id/xml', async (req, reply) => {
    exigir(req, 'fiscal.consultar');
    const { id } = validar(parametroId, req.params);
    const [n] = await banco.query<{ xml: string | null; chave: string | null }>('SELECT xml, chave FROM nota_fiscal WHERE id = $1', [id]);
    if (!n) throw new ErroHttp(404, 'nota não encontrada');
    if (!n.xml) throw new ErroHttp(404, 'esta nota não tem XML (não foi autorizada)');
    return enviarArquivo(reply, `nfce-${n.chave}.xml`, 'application/xml; charset=utf-8', n.xml);
  });

  /** Exportação do mês para o contador: planilha (CSV). */
  app.get('/api/fiscal/exportacao.csv', async (req, reply) => {
    exigir(req, 'fiscal.consultar');
    const { mes } = validar(z.object({ mes: z.string() }), req.query);
    const linhas = await notasDoMes(banco, mes);
    return enviarArquivo(reply, `notas-fiscais-${mes}.csv`, 'text/csv; charset=utf-8', csvNotas(linhas));
  });

  /** Exportação do mês para o contador: ZIP com a planilha e os XMLs (autorizadas e cancelamentos). */
  app.get('/api/fiscal/exportacao.zip', async (req, reply) => {
    exigir(req, 'fiscal.consultar');
    const { mes } = validar(z.object({ mes: z.string() }), req.query);
    const linhas = await notasDoMes(banco, mes);
    const arquivos: ArquivoZip[] = [{ nome: `notas-fiscais-${mes}.csv`, conteudo: csvNotas(linhas) }];
    for (const l of linhas) {
      const pasta = l.ambiente === 'PRODUCAO' ? 'xml' : `xml-${l.ambiente.toLowerCase()}-sem-valor-fiscal`;
      if (l.xml) arquivos.push({ nome: `${pasta}/${l.chave}-nfce.xml`, conteudo: l.xml });
      if (l.xml_cancelamento) arquivos.push({ nome: `${pasta}/${l.chave}-cancelamento.xml`, conteudo: l.xml_cancelamento });
    }
    return enviarArquivo(reply, `notas-fiscais-${mes}.zip`, 'application/zip', gerarZip(arquivos));
  });
}
