import {
  ErroValorInvalido,
  FUSO_LOJA,
  PRAZO_RESERVA_MINUTOS,
  ROTULO_STATUS_PEDIDO,
  formatarReais,
  aplicarCupom,
  dataLocal,
  normalizarCodigoCupom,
  STATUS_PEDIDO,
  UNIDADES,
  ehUnidade,
  estoqueBaixado,
  proximosStatusDaLoja,
  reservaAtiva,
  situacaoNoSite,
  taxaEntregaProvisoria,
  totalItem,
  validarMudancaStatus,
  validarNovoPedido,
  validarQuantidade,
  type CobrancaPublica,
  type FormaPagamentoOnline,
  type ItemPedidoPublico,
  type NovoPedidoOnline,
  type PedidoPublico,
  type StatusPedido,
  type TipoEntrega,
  type Unidade,
} from '@frutas/dominio';
import type { FastifyBaseLogger } from 'fastify';
import { iso, num, type Banco, type Executor } from './banco.ts';
import { codigoPg } from './errosBanco.ts';
import { ErroHttp, ErroIntegridade, type UsuarioSessao } from './http.ts';
import { formasAceitas, type GatewayPagamento, type StatusCobranca } from './pagamento/gateway.ts';
import { lerConfigLoja, type ConfigLoja } from './configLoja.ts';
import { aplicarMovimentacao } from './rotas/estoque.ts';
import { paraJsonb } from './rotas/vendas.ts';
import { uuidv7 } from './util.ts';
import { fotoUrlDaLinha, sqlFotoUrl } from './fotos.ts';

/**
 * Pedidos da loja online (site) — o lado do servidor do fluxo do doc 20 §3.2:
 *   pedido → RESERVA (saldo_estoque.reservado_milesimos) → pagamento confirmado NO GATEWAY → BAIXA (VENDA_ONLINE,
 *   mesmo aplicarMovimentacao do caixa) → a loja separa → entrega/retirada.
 * Regras puras (status, transições, taxa, prazo) ficam em @frutas/dominio/pedidoOnline.ts.
 *
 * Travas (sem deadlock): sempre pedido_online primeiro, depois saldo_estoque em ordem de produto_id
 * (a mesma ordem da sincronização do caixa).
 *
 * DECISÃO (doc 10 §10.2 "canal ONLINE"): o pedido pago NÃO vira linha em `venda`. A tabela venda exige dispositivo
 * (caixa), sequência do caixa e usuário vendedor — tudo artificial para o site, e a sequência entraria na detecção de
 * lacunas do caixa. Em vez disso o total do dia sai em GET /api/pedidos/resumo (totalPagoHojeCentavos) e o estoque
 * fica no mesmo livro (movimentacao_estoque VENDA_ONLINE). Rever quando houver relatório por canal (doc 14).
 */

export const ORIGEM_PEDIDO = 'PEDIDO_ONLINE';
const STATUS_COM_ESTOQUE_BAIXADO = STATUS_PEDIDO.filter(estoqueBaixado);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function ehUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID.test(v);
}

// ---------------------------------------------------------------- leitura

interface LinhaPedido {
  id: string;
  numero: number;
  status: StatusPedido;
  cliente_nome: string;
  cliente_telefone: string;
  entrega_tipo: TipoEntrega;
  entrega_endereco: string | null;
  taxa_entrega_centavos: unknown;
  pagamento: FormaPagamentoOnline;
  observacao: string | null;
  subtotal_centavos: unknown;
  total_centavos: unknown;
  reserva_ate: unknown;
  criado_em: unknown;
  pago_em: unknown;
  gateway: string;
  cobranca_id: string | null;
  cobranca_dados: unknown;
  atualizado_em: unknown;
  cancelado_em: unknown;
  cancelado_motivo: string | null;
  cancelado_por_nome: string | null;
  estorno_pendente: boolean;
  desconto_centavos: unknown;
  cupom_codigo: string | null;
}

interface LinhaItem {
  pedido_id: string;
  produto_id: string;
  nome_snapshot: string;
  unidade_snapshot: string;
  icone_snapshot: string | null;
  /** Foto ATUAL do produto (fotos.ts), não um retrato do momento do pedido. */
  foto_url_tela: string | null;
  quantidade_milesimos: unknown;
  preco_unitario_centavos: unknown;
  subtotal_centavos: unknown;
}

interface LinhaEvento {
  pedido_id: string;
  de: StatusPedido | null;
  para: StatusPedido;
  origem: string;
  usuario_nome: string | null;
  quando: unknown;
  detalhe: string | null;
}

const SELECT_PEDIDO = `SELECT p.*, u.nome AS cancelado_por_nome, cp.codigo AS cupom_codigo
                         FROM pedido_online p LEFT JOIN usuario u ON u.id = p.cancelado_por
                         LEFT JOIN cupom cp ON cp.id = p.cupom_id`;

function cobrancaDe(l: LinhaPedido): CobrancaPublica | null {
  const d = l.cobranca_dados;
  if (d === null || d === undefined) return null;
  return (typeof d === 'string' ? JSON.parse(d) : d) as CobrancaPublica;
}

function itemPublico(i: LinhaItem): ItemPedidoPublico {
  if (!ehUnidade(i.unidade_snapshot)) throw new ErroIntegridade(`item do pedido ${i.pedido_id} com unidade ${i.unidade_snapshot}`);
  return {
    produtoId: i.produto_id,
    nome: i.nome_snapshot,
    icone: i.icone_snapshot,
    fotoUrl: fotoUrlDaLinha(i.foto_url_tela),
    unidade: i.unidade_snapshot,
    quantidadeMilesimos: num(i.quantidade_milesimos),
    precoUnitarioCentavos: num(i.preco_unitario_centavos),
    totalCentavos: num(i.subtotal_centavos),
  };
}

function pedidoPublico(l: LinhaPedido, itens: LinhaItem[]): PedidoPublico {
  const its = itens.map(itemPublico);
  return {
    codigo: l.id,
    numero: num(l.numero),
    criadoEm: iso(l.criado_em),
    status: l.status,
    cliente: { nome: l.cliente_nome },
    entrega: { tipo: l.entrega_tipo, endereco: l.entrega_endereco, taxaCentavos: num(l.taxa_entrega_centavos) },
    pagamento: l.pagamento,
    itens: its,
    subtotalCentavos: num(l.subtotal_centavos),
    descontoCentavos: num(l.desconto_centavos),
    cupom: l.cupom_codigo,
    totalCentavos: num(l.total_centavos),
    temItemPorPeso: its.some((i) => UNIDADES[i.unidade].fracionavel),
    reservaAte: reservaAtiva(l.status) ? iso(l.reserva_ate) : null,
  };
}

/** Visão da retaguarda: tudo do público + contato, endereço, cobrança, cancelamento e histórico. */
function pedidoPainel(l: LinhaPedido, itens: LinhaItem[], eventos: LinhaEvento[]) {
  const cobranca = cobrancaDe(l);
  return {
    id: l.id,
    ...pedidoPublico(l, itens),
    cliente: { nome: l.cliente_nome, telefone: l.cliente_telefone },
    rotuloStatus: ROTULO_STATUS_PEDIDO[l.status],
    observacao: l.observacao,
    pagoEm: l.pago_em ? iso(l.pago_em) : null,
    atualizadoEm: iso(l.atualizado_em),
    estornoPendente: l.estorno_pendente,
    cancelamento: l.cancelado_em
      ? { motivo: l.cancelado_motivo, por: l.cancelado_por_nome, em: iso(l.cancelado_em) }
      : null,
    cobranca: {
      gateway: l.gateway,
      id: l.cobranca_id,
      simulada: cobranca?.simulada ?? false,
      confirmacaoManual: cobranca?.tipo === 'PIX' && cobranca.confirmacaoManual === true,
    },
    /** Pix pela chave ainda não confirmado (aguardando ou com reserva vencida): mostra "Confirmar recebimento". */
    podeConfirmarPagamento:
      cobranca?.tipo === 'PIX' && cobranca.confirmacaoManual === true && (l.status === 'AGUARDANDO_PAGAMENTO' || l.status === 'EXPIRADO'),
    proximosStatus: proximosStatusDaLoja(l.status, l.entrega_tipo),
    eventos: eventos.map((e) => ({
      de: e.de,
      para: e.para,
      quem: e.origem === 'USUARIO' ? (e.usuario_nome ?? 'usuário') : e.origem,
      quando: iso(e.quando),
      detalhe: e.detalhe,
    })),
  };
}
export type PedidoPainel = ReturnType<typeof pedidoPainel>;

async function linhaPedido(db: Executor, id: string, travar = false): Promise<LinhaPedido | undefined> {
  // FOR UPDATE não pode ir no lado opcional do LEFT JOIN: trava só a linha do pedido.
  const [l] = await db.query<LinhaPedido>(`${SELECT_PEDIDO} WHERE p.id = $1${travar ? ' FOR UPDATE OF p' : ''}`, [id]);
  return l;
}

async function itensDe(db: Executor, ids: string[]): Promise<LinhaItem[]> {
  if (ids.length === 0) return [];
  return db.query<LinhaItem>(
    `SELECT i.*, ${sqlFotoUrl('p')} AS foto_url_tela
       FROM item_pedido_online i LEFT JOIN produto p ON p.id = i.produto_id
      WHERE i.pedido_id = ANY($1::uuid[]) ORDER BY i.pedido_id, i.ordem`,
    [ids],
  );
}

async function eventosDe(db: Executor, ids: string[]): Promise<LinhaEvento[]> {
  if (ids.length === 0) return [];
  return db.query<LinhaEvento>(
    `SELECT e.pedido_id, e.de, e.para, e.origem, u.nome AS usuario_nome, e.quando, e.detalhe
       FROM evento_pedido_online e LEFT JOIN usuario u ON u.id = e.usuario_id
      WHERE e.pedido_id = ANY($1::uuid[]) ORDER BY e.quando, e.id`,
    [ids],
  );
}

export async function buscarPedidoPublico(db: Executor, codigo: string) {
  const l = await linhaPedido(db, codigo);
  if (!l) return null;
  return { pedido: pedidoPublico(l, await itensDe(db, [l.id])), cobranca: cobrancaDe(l) };
}

export async function buscarPedidoPainel(db: Executor, id: string): Promise<PedidoPainel> {
  const l = await linhaPedido(db, id);
  if (!l) throw new ErroHttp(404, 'pedido não encontrado');
  return pedidoPainel(l, await itensDe(db, [id]), await eventosDe(db, [id]));
}

export async function listarPedidosPainel(
  db: Executor,
  filtro: { status?: StatusPedido; desde?: string },
): Promise<PedidoPainel[]> {
  const linhas = await db.query<LinhaPedido>(
    `${SELECT_PEDIDO}
      WHERE ($1::text IS NULL OR p.status = $1) AND ($2::timestamptz IS NULL OR p.criado_em >= $2)
      ORDER BY p.criado_em DESC, p.numero DESC
      LIMIT 200`,
    [filtro.status ?? null, filtro.desde ?? null],
  );
  const ids = linhas.map((l) => l.id);
  const itens = await itensDe(db, ids);
  const eventos = await eventosDe(db, ids);
  return linhas.map((l) =>
    pedidoPainel(
      l,
      itens.filter((i) => i.pedido_id === l.id),
      eventos.filter((e) => e.pedido_id === l.id),
    ),
  );
}

/** Selo do menu ("PAGO" = novos a separar) e total dos pedidos pagos hoje (fuso da loja). */
export async function resumoPedidos(db: Executor) {
  const porStatus = Object.fromEntries(STATUS_PEDIDO.map((s) => [s, 0])) as Record<StatusPedido, number>;
  for (const l of await db.query<{ status: StatusPedido; n: unknown }>(
    'SELECT status, count(*) AS n FROM pedido_online GROUP BY status',
  )) {
    porStatus[l.status] = num(l.n);
  }
  // "Pago hoje" = pago hoje e com estoque baixado (cancelado depois de pago não conta: o dinheiro volta).
  const [hoje] = await db.query<{ n: unknown; total: unknown }>(
    `SELECT count(*) AS n, coalesce(sum(total_centavos), 0) AS total FROM pedido_online
      WHERE pago_em IS NOT NULL AND status = ANY($2::text[])
        AND (pago_em AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date`,
    [FUSO_LOJA, STATUS_COM_ESTOQUE_BAIXADO],
  );
  return {
    porStatus,
    novosASeparar: porStatus.PAGO,
    quantidadePagosHoje: num(hoje?.n),
    totalPagoHojeCentavos: num(hoje?.total),
  };
}

// ---------------------------------------------------------------- escrita (auxiliares)

type Quem = { origem: 'SITE' | 'GATEWAY' | 'SISTEMA' } | { origem: 'USUARIO'; usuarioId: string };

async function registrarEvento(
  tx: Executor,
  pedidoId: string,
  de: StatusPedido | null,
  para: StatusPedido,
  quem: Quem,
  detalhe: string | null = null,
): Promise<void> {
  await tx.query(
    `INSERT INTO evento_pedido_online (id, pedido_id, de, para, origem, usuario_id, detalhe)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [uuidv7(), pedidoId, de, para, quem.origem, quem.origem === 'USUARIO' ? quem.usuarioId : null, detalhe],
  );
}

interface ItemEstoque {
  produto_id: string;
  quantidade_milesimos: unknown;
  nome_snapshot: string;
}

/** Itens em ordem de produto_id (ordem de trava do saldo_estoque). */
async function itensParaEstoque(tx: Executor, pedidoId: string): Promise<ItemEstoque[]> {
  return tx.query<ItemEstoque>(
    `SELECT produto_id, quantidade_milesimos, nome_snapshot FROM item_pedido_online
      WHERE pedido_id = $1 ORDER BY produto_id, ordem`,
    [pedidoId],
  );
}

/** Soma (sinal +1) ou devolve (−1) a reserva. Nunca deixa o reservado negativo. */
async function ajustarReservado(tx: Executor, itens: { produto_id: string; quantidade_milesimos: unknown }[], sinal: 1 | -1) {
  const ordenados = [...itens].sort((a, b) => (a.produto_id < b.produto_id ? -1 : a.produto_id > b.produto_id ? 1 : 0));
  for (const i of ordenados) {
    await tx.query(
      `UPDATE saldo_estoque SET reservado_milesimos = greatest(0, reservado_milesimos + $2), atualizado_em = now()
        WHERE produto_id = $1`,
      [i.produto_id, sinal * num(i.quantidade_milesimos)],
    );
  }
}

async function registrarConflitoPedido(tx: Executor, pedidoId: string, tipo: string, descricao: string) {
  await tx.query(
    `INSERT INTO conflito (id, tipo, referencia_tipo, referencia_id, descricao) VALUES ($1, $2, $3, $4, $5)`,
    [uuidv7(), tipo, ORIGEM_PEDIDO, pedidoId, descricao],
  );
}

// ---------------------------------------------------------------- expiração (preguiçosa)

/**
 * AGUARDANDO_PAGAMENTO com reserva vencida → EXPIRADO, devolvendo o reservado. Chamada "preguiçosa": ao criar pedido,
 * ao ler o catálogo/pedido do site e ao listar o painel (sem tarefa agendada). Dentro de transação.
 */
export async function expirarVencidos(tx: Executor): Promise<number> {
  const vencidos = await tx.query<{ id: string }>(
    `UPDATE pedido_online SET status = 'EXPIRADO', atualizado_em = now()
      WHERE status = 'AGUARDANDO_PAGAMENTO' AND reserva_ate < now()
      RETURNING id`,
  );
  if (vencidos.length === 0) return 0;
  const ids = vencidos.map((v) => v.id);
  const porProduto = await tx.query<{ produto_id: string; quantidade_milesimos: unknown }>(
    `SELECT produto_id, sum(quantidade_milesimos) AS quantidade_milesimos FROM item_pedido_online
      WHERE pedido_id = ANY($1::uuid[]) GROUP BY produto_id`,
    [ids],
  );
  await ajustarReservado(tx, porProduto, -1);
  for (const id of ids) {
    await registrarEvento(tx, id, 'AGUARDANDO_PAGAMENTO', 'EXPIRADO', { origem: 'SISTEMA' }, 'reserva venceu sem pagamento; estoque liberado');
  }
  return ids.length;
}

export async function expirarReservasVencidas(banco: Banco): Promise<number> {
  // Leitura barata primeiro (índice parcial): o caso comum é não haver nada vencido e não abrir transação.
  const [algum] = await banco.query(
    `SELECT 1 FROM pedido_online WHERE status = 'AGUARDANDO_PAGAMENTO' AND reserva_ate < now() LIMIT 1`,
  );
  if (!algum) return 0;
  return banco.transacao(expirarVencidos);
}

// ---------------------------------------------------------------- criação

export type ResultadoCriacao =
  | { tipo: 'CRIADO' | 'JA_EXISTIA'; pedido: PedidoPublico; cobranca: CobrancaPublica }
  | { tipo: 'INDISPONIVEL'; indisponiveis: { produtoId: string; nome: string | null }[] };

interface LinhaProdutoPedido {
  id: string;
  nome: string;
  unidade: string;
  icone: string | null;
  preco_centavos: unknown;
  ativo: boolean;
  vendido_online: boolean;
  esgotado_manual: boolean;
  margem_seguranca_milesimos: unknown;
  saldo: unknown;
  reservado: unknown;
}

/**
 * POST /api/loja/pedidos. O site NÃO manda preço: vale o preço de VAREJO atual do cadastro (Q-037: atacado pelo site
 * em aberto). Mesma `idempotencia` devolve o pedido já criado (mesmo que o conteúdo reenviado seja diferente: o
 * primeiro vale). A cobrança é criada no gateway DEPOIS do commit (nunca chamada externa dentro da transação);
 * se o gateway falhar, o pedido e a reserva ficam e o reenvio com a mesma idempotência tenta a cobrança de novo.
 */
export async function criarPedido(
  banco: Banco,
  gateway: GatewayPagamento,
  corpo: unknown,
  log: FastifyBaseLogger,
): Promise<ResultadoCriacao> {
  const novo = corpo as NovoPedidoOnline;
  validarNovoPedido(novo);
  if (!novo.itens.every((i) => ehUuid(i.produtoId))) throw new ErroValorInvalido('produto inválido');

  const existente = await idPorIdempotencia(banco, novo.idempotencia);
  if (existente) return { tipo: 'JA_EXISTIA', ...(await comCobranca(banco, gateway, existente, log)) };

  // Regras da loja (doc 32, itens A e B): forma de pagamento do gateway, retirada/entrega ligadas, pedido mínimo, taxa.
  if (!formasAceitas(gateway).includes(novo.pagamento)) {
    throw new ErroValorInvalido(
      novo.pagamento === 'CARTAO' ? 'o cartão ainda não está disponível no site; pague com Pix' : 'forma de pagamento indisponível',
    );
  }
  const config = await lerConfigLoja(banco);
  if (novo.entrega.tipo === 'ENTREGA' && !config.entregaAtiva) {
    throw new ErroValorInvalido('a loja não está fazendo entrega pelo site no momento; escolha retirar na loja');
  }
  if (novo.entrega.tipo === 'RETIRADA' && !config.retiradaAtiva) {
    throw new ErroValorInvalido('a retirada na loja está desligada no momento; escolha entrega');
  }

  let criado: { id: string } | { indisponiveis: { produtoId: string; nome: string | null }[] };
  try {
    criado = await banco.transacao((tx) => reservarECriar(tx, gateway, novo, config));
  } catch (erro) {
    // Mesmo pedido enviado duas vezes ao mesmo tempo: o segundo cai na UNIQUE da idempotência.
    if (codigoPg(erro) !== '23505') throw erro;
    const id = await idPorIdempotencia(banco, novo.idempotencia);
    if (!id) throw erro;
    return { tipo: 'JA_EXISTIA', ...(await comCobranca(banco, gateway, id, log)) };
  }
  if ('indisponiveis' in criado) return { tipo: 'INDISPONIVEL', indisponiveis: criado.indisponiveis };
  return { tipo: 'CRIADO', ...(await comCobranca(banco, gateway, criado.id, log)) };
}

async function idPorIdempotencia(db: Executor, idempotencia: string): Promise<string | null> {
  const [l] = await db.query<{ id: string }>('SELECT id FROM pedido_online WHERE idempotencia = $1', [idempotencia]);
  return l?.id ?? null;
}

async function reservarECriar(tx: Executor, gateway: GatewayPagamento, novo: NovoPedidoOnline, config: ConfigLoja) {
  await expirarVencidos(tx);
  const ids = [...new Set(novo.itens.map((i) => i.produtoId.toLowerCase()))].sort();
  // Garante a linha de saldo (produto sem nenhuma movimentação) para poder travá-la.
  await tx.query(
    `INSERT INTO saldo_estoque (produto_id) SELECT id FROM produto WHERE id = ANY($1::uuid[]) ON CONFLICT (produto_id) DO NOTHING`,
    [ids],
  );
  const linhas = await tx.query<LinhaProdutoPedido>(
    `SELECT p.id, p.nome, p.unidade, p.icone, p.preco_centavos, p.ativo, p.vendido_online, p.esgotado_manual,
            p.margem_seguranca_milesimos, s.quantidade_milesimos AS saldo, s.reservado_milesimos AS reservado
       FROM saldo_estoque s JOIN produto p ON p.id = s.produto_id
      WHERE s.produto_id = ANY($1::uuid[])
      ORDER BY s.produto_id
      FOR UPDATE OF s`,
    [ids],
  );
  const porId = new Map(linhas.map((l) => [l.id, l]));

  // 1º a quantidade (400: erro do pedido), depois a disponibilidade (409: falta de estoque).
  const itens = novo.itens.map((i) => {
    const p = porId.get(i.produtoId.toLowerCase());
    if (p && !ehUnidade(p.unidade)) throw new ErroIntegridade(`produto ${p.id} com unidade desconhecida: ${p.unidade}`);
    if (p) validarQuantidade(p.unidade as Unidade, i.quantidadeMilesimos);
    return { pedido: i, produto: p };
  });
  const indisponiveis = itens
    .filter(({ pedido, produto: p }) => {
      if (!p || !p.ativo || !p.vendido_online) return true;
      const { disponivel } = situacaoNoSite({
        saldo: num(p.saldo),
        reservado: num(p.reservado),
        margemSeguranca: num(p.margem_seguranca_milesimos),
        esgotadoManual: p.esgotado_manual,
        vendidoOnline: p.vendido_online,
      });
      return disponivel < pedido.quantidadeMilesimos;
    })
    // Só id e nome: NUNCA saldo, reservado ou margem (doc 20 §3.3).
    .map(({ pedido, produto }) => ({ produtoId: pedido.produtoId, nome: produto?.nome ?? null }));
  if (indisponiveis.length > 0) return { indisponiveis };

  const calculados = itens.map(({ pedido, produto }) => {
    const p = produto!;
    const preco = num(p.preco_centavos);
    const unidade = p.unidade as Unidade;
    return { p, unidade, preco, q: pedido.quantidadeMilesimos, total: totalItem({ unidade, quantidadeMilesimos: pedido.quantidadeMilesimos, precoUnitarioCentavos: preco }) };
  });
  const subtotal = calculados.reduce((s, c) => s + c.total, 0);
  if (subtotal < config.pedidoMinimoCentavos) {
    throw new ErroValorInvalido(`o pedido mínimo do site é ${formatarReais(config.pedidoMinimoCentavos)}`);
  }
  const cupom = novo.cupom?.trim() ? await descontoDoCupom(tx, novo.cupom, subtotal) : null;
  const desconto = cupom?.descontoCentavos ?? 0;
  // Taxa única definida pela loja; sem ela, a fórmula provisória (Q-040).
  const taxa =
    novo.entrega.tipo === 'ENTREGA' && config.taxaEntregaFixaCentavos !== null
      ? config.taxaEntregaFixaCentavos
      : taxaEntregaProvisoria(novo.entrega.tipo);
  const id = uuidv7();
  const endereco = novo.entrega.tipo === 'ENTREGA' ? novo.entrega.endereco.trim() : null;
  const observacao = novo.observacao?.trim() || null;
  await tx.query(
    `INSERT INTO pedido_online (id, idempotencia, status, cliente_nome, cliente_telefone, entrega_tipo, entrega_endereco,
                                taxa_entrega_centavos, pagamento, observacao, subtotal_centavos, total_centavos,
                                reserva_ate, gateway, cupom_id, desconto_centavos)
     VALUES ($1, $2, 'AGUARDANDO_PAGAMENTO', $3, $4, $5, $6, $7, $8, $9, $10, $11,
             now() + make_interval(mins => $12::int), $13, $14, $15)`,
    [
      id,
      novo.idempotencia,
      novo.cliente.nome.trim(),
      String(novo.cliente.telefone).replace(/\D/g, ''),
      novo.entrega.tipo,
      endereco,
      taxa,
      novo.pagamento,
      observacao,
      subtotal,
      subtotal - desconto + taxa,
      gateway.prazoReservaMinutos ?? PRAZO_RESERVA_MINUTOS,
      gateway.nome,
      cupom?.id ?? null,
      desconto,
    ],
  );
  for (const [n, c] of calculados.entries()) {
    await tx.query(
      `INSERT INTO item_pedido_online (id, pedido_id, ordem, produto_id, nome_snapshot, unidade_snapshot, icone_snapshot,
                                       quantidade_milesimos, preco_unitario_centavos, subtotal_centavos)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [uuidv7(), id, n + 1, c.p.id, c.p.nome, c.unidade, c.p.icone, c.q, c.preco, c.total],
    );
  }
  await ajustarReservado(tx, calculados.map((c) => ({ produto_id: c.p.id, quantidade_milesimos: c.q })), 1);
  await registrarEvento(tx, id, null, 'AGUARDANDO_PAGAMENTO', { origem: 'SITE' }, 'pedido feito no site; estoque reservado');
  return { id };
}

// ---------------------------------------------------------------- cupons (doc 32 item K)

interface LinhaCupom {
  id: string;
  codigo: string;
  descricao: string | null;
  tipo: 'PERCENTUAL' | 'VALOR';
  valor: unknown;
  pedido_minimo_centavos: unknown;
  valido_de: unknown;
  valido_ate: unknown;
  limite_usos: number | null;
  ativo: boolean;
}

const dataTexto = (v: unknown): string | null =>
  v === null || v === undefined ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);

/**
 * Confere o cupom e calcula o desconto. Dentro da transação do pedido, trava a linha do cupom (FOR UPDATE) para o
 * limite de usos valer com pedidos simultâneos. Uso = pedidos com o cupom que não expiraram nem foram cancelados.
 */
export async function descontoDoCupom(
  db: Executor,
  codigo: string,
  subtotalCentavos: number,
  travar = true,
): Promise<{ id: string; codigo: string; descricao: string | null; descontoCentavos: number }> {
  const [c] = await db.query<LinhaCupom>(
    `SELECT * FROM cupom WHERE codigo = $1${travar ? ' FOR UPDATE' : ''}`,
    [normalizarCodigoCupom(codigo)],
  );
  if (!c) throw new ErroValorInvalido('cupom não encontrado: confira o código');
  const [{ usos } = { usos: 0 }] = await db.query<{ usos: number }>(
    `SELECT count(*)::int AS usos FROM pedido_online WHERE cupom_id = $1 AND status NOT IN ('EXPIRADO','CANCELADO')`,
    [c.id],
  );
  const descontoCentavos = aplicarCupom(
    {
      codigo: c.codigo,
      tipo: c.tipo,
      valor: num(c.valor),
      pedidoMinimoCentavos: num(c.pedido_minimo_centavos),
      validoDe: dataTexto(c.valido_de),
      validoAte: dataTexto(c.valido_ate),
      limiteUsos: c.limite_usos,
      ativo: c.ativo,
    },
    { subtotalCentavos, hoje: dataLocal(new Date()), usos },
  );
  return { id: c.id, codigo: c.codigo, descricao: c.descricao, descontoCentavos };
}

/**
 * Pedido + cobrança; emite a cobrança no gateway se ainda não houver (pedido aguardando pagamento).
 * Duas chamadas simultâneas podem emitir duas cobranças no gateway: só a primeira é gravada (a outra expira sozinha).
 */
async function comCobranca(banco: Banco, gateway: GatewayPagamento, id: string, log: FastifyBaseLogger) {
  let l = await linhaPedido(banco, id);
  if (!l) throw new ErroIntegridade(`pedido ${id} sumiu`);
  if (!l.cobranca_id && l.status === 'AGUARDANDO_PAGAMENTO') {
    let criada;
    try {
      criada = await gateway.criarCobranca({
        codigo: l.id,
        numero: num(l.numero),
        totalCentavos: num(l.total_centavos),
        pagamento: l.pagamento,
        expiraEm: new Date(iso(l.reserva_ate)),
        descricao: `Pedido ${num(l.numero)} - CK Frutas`,
      });
    } catch (erro) {
      log.error({ err: erro, pedidoId: id, gateway: gateway.nome }, 'falha ao criar a cobrança no gateway');
      throw new ErroHttp(503, 'não foi possível gerar o pagamento agora; tente de novo em instantes');
    }
    await banco.query(
      `UPDATE pedido_online SET cobranca_id = $2, cobranca_dados = $3::jsonb, atualizado_em = now()
        WHERE id = $1 AND cobranca_id IS NULL`,
      [id, criada.id, JSON.stringify(criada.publica)],
    );
    l = (await linhaPedido(banco, id))!;
  }
  const cobranca = cobrancaDe(l);
  if (!cobranca) throw new ErroHttp(503, 'pagamento do pedido indisponível no momento');
  return { pedido: pedidoPublico(l, await itensDe(banco, [id])), cobranca };
}

/** GET público: emite a cobrança que faltou (gateway fora do ar na criação); se falhar de novo, devolve null. */
export async function pedidoPublicoComCobranca(banco: Banco, gateway: GatewayPagamento, codigo: string, log: FastifyBaseLogger) {
  const atual = await buscarPedidoPublico(banco, codigo);
  if (!atual || atual.cobranca || atual.pedido.status !== 'AGUARDANDO_PAGAMENTO') return atual;
  try {
    return await comCobranca(banco, gateway, codigo, log);
  } catch {
    return atual;
  }
}

// ---------------------------------------------------------------- pagamento

/**
 * Aviso de pagamento (webhook, ou a simulação): registra em evento_gateway, CONSULTA o gateway (o corpo do aviso não é
 * confiável) e, se o gateway disser PAGO, confirma. Repetir o aviso não tem efeito (confirmarPagamento é idempotente).
 */
export async function processarAvisoGateway(
  banco: Banco,
  gateway: GatewayPagamento,
  cobrancaId: string | null,
  payload: unknown,
  log: FastifyBaseLogger,
): Promise<StatusCobranca | 'IGNORADO'> {
  const eventoId = uuidv7();
  await banco.query('INSERT INTO evento_gateway (id, gateway, cobranca_id, payload) VALUES ($1, $2, $3, $4::jsonb)', [
    eventoId,
    gateway.nome,
    cobrancaId,
    paraJsonb(payload ?? null),
  ]);
  if (!cobrancaId) {
    await banco.query(`UPDATE evento_gateway SET processado_em = now(), resultado = 'IGNORADO' WHERE id = $1`, [eventoId]);
    return 'IGNORADO';
  }
  try {
    const status = await gateway.consultarCobranca(cobrancaId);
    if (status === 'PAGO') await confirmarPagamento(banco, gateway.nome, cobrancaId);
    await banco.query('UPDATE evento_gateway SET processado_em = now(), resultado = $2 WHERE id = $1', [eventoId, status]);
    return status;
  } catch (erro) {
    log.error({ err: erro, cobrancaId, gateway: gateway.nome }, 'falha ao processar aviso do gateway');
    await banco.query('UPDATE evento_gateway SET erro = $2 WHERE id = $1', [eventoId, String(erro).slice(0, 500)]);
    // 5xx: o gateway reenvia o aviso depois.
    throw new ErroHttp(503, 'não foi possível confirmar o pagamento agora');
  }
}

/**
 * Confirmação ÚNICA do pagamento (só chamar depois que o GATEWAY respondeu PAGO). Idempotente, em transação.
 * - AGUARDANDO_PAGAMENTO → PAGO: devolve a reserva e baixa o estoque (VENDA_ONLINE), como a venda do caixa.
 * - EXPIRADO → PAGO: PROVISÓRIO (Q-010) — o cliente pagou, então confirma mesmo com a reserva já devolvida.
 *   Se o saldo ficar negativo (o caixa vendeu nesse meio-tempo), vira conflito ESTOQUE_NEGATIVO para a loja tratar
 *   (ligar para o cliente, trocar item ou estornar). O mesmo vale se o caixa vendeu o que estava reservado.
 * - CANCELADO: não volta a pago; registra o evento e marca estorno pendente (reembolso manual, Q-015).
 * - Já pago/andando: sem efeito.
 */
export async function confirmarPagamento(
  banco: Banco,
  gatewayNome: string,
  cobrancaId: string,
  quem: Quem = { origem: 'GATEWAY' },
): Promise<'CONFIRMADO' | 'JA_CONFIRMADO' | 'ESTORNO_PENDENTE' | 'DESCONHECIDA'> {
  return banco.transacao(async (tx) => {
    const [p] = await tx.query<{ id: string; numero: number; status: StatusPedido; pago_em: unknown }>(
      'SELECT id, numero, status, pago_em FROM pedido_online WHERE gateway = $1 AND cobranca_id = $2 FOR UPDATE',
      [gatewayNome, cobrancaId],
    );
    if (!p) return 'DESCONHECIDA';
    if (estoqueBaixado(p.status)) return 'JA_CONFIRMADO';
    if (p.status === 'CANCELADO') {
      if (p.pago_em) return 'JA_CONFIRMADO';
      await tx.query(
        'UPDATE pedido_online SET pago_em = now(), estorno_pendente = true, atualizado_em = now() WHERE id = $1',
        [p.id],
      );
      await registrarEvento(
        tx,
        p.id,
        'CANCELADO',
        'CANCELADO',
        quem,
        'pagamento recebido de pedido já cancelado: devolver ao cliente (estorno manual, Q-015)',
      );
      await registrarConflitoPedido(tx, p.id, 'PAGAMENTO_PEDIDO_CANCELADO', `pedido do site nº ${num(p.numero)} foi pago depois de cancelado: estornar o pagamento`);
      return 'ESTORNO_PENDENTE';
    }
    const expirado = p.status === 'EXPIRADO';
    const itens = await itensParaEstoque(tx, p.id);
    if (!expirado) await ajustarReservado(tx, itens, -1);
    for (const i of itens) {
      const saldo = await aplicarMovimentacao(tx, {
        produtoId: i.produto_id,
        tipo: 'VENDA_ONLINE',
        deltaMilesimos: -num(i.quantidade_milesimos),
        motivo: `pedido do site nº ${num(p.numero)}`,
        origemTipo: ORIGEM_PEDIDO,
        origemId: p.id,
        usuarioId: quem.origem === 'USUARIO' ? quem.usuarioId : null,
      });
      if (saldo < 0) {
        await registrarConflitoPedido(tx, p.id, 'ESTOQUE_NEGATIVO', `${i.nome_snapshot}: saldo ficou ${saldo} milésimos (pedido do site nº ${num(p.numero)})`);
      }
    }
    await tx.query(
      `UPDATE pedido_online SET status = 'PAGO', pago_em = now(), confirmado_por = $2, atualizado_em = now() WHERE id = $1`,
      [p.id, quem.origem === 'USUARIO' ? quem.usuarioId : null],
    );
    const como = quem.origem === 'USUARIO' ? 'pagamento confirmado pela loja (Pix pela chave)' : 'pagamento confirmado no gateway';
    await registrarEvento(
      tx,
      p.id,
      p.status,
      'PAGO',
      quem,
      expirado ? `${como} depois de a reserva expirar (Q-010): conferir o estoque` : como,
    );
    return 'CONFIRMADO';
  });
}

// ---------------------------------------------------------------- painel: mudança de status

/**
 * A loja muda o status (validarMudancaStatus do domínio). CANCELADO exige motivo:
 * - reserva ativa → devolve o reservado;
 * - estoque já baixado → CANCELAMENTO_VENDA (+q) e marca "estorno do pagamento pendente" (reembolso real depende do
 *   gateway; PROVISÓRIO Q-015 — hoje a loja devolve à mão).
 */
export async function mudarStatus(
  banco: Banco,
  id: string,
  novo: StatusPedido,
  motivo: string | undefined,
  usuario: UsuarioSessao,
): Promise<void> {
  await banco.transacao(async (tx) => {
    await expirarVencidos(tx);
    const p = await linhaPedido(tx, id, true);
    if (!p) throw new ErroHttp(404, 'pedido não encontrado');
    validarMudancaStatus(p.status, novo, p.entrega_tipo);
    const quem: Quem = { origem: 'USUARIO', usuarioId: usuario.id };
    if (novo !== 'CANCELADO') {
      await tx.query('UPDATE pedido_online SET status = $2, atualizado_em = now() WHERE id = $1', [id, novo]);
      await registrarEvento(tx, id, p.status, novo, quem, motivo ?? null);
      return;
    }
    if (!motivo) throw new ErroValorInvalido('informe o motivo do cancelamento');
    const itens = await itensParaEstoque(tx, id);
    let estornar = false;
    if (reservaAtiva(p.status)) {
      await ajustarReservado(tx, itens, -1);
    } else if (estoqueBaixado(p.status)) {
      estornar = true;
      for (const i of itens) {
        await aplicarMovimentacao(tx, {
          produtoId: i.produto_id,
          tipo: 'CANCELAMENTO_VENDA',
          deltaMilesimos: num(i.quantidade_milesimos),
          motivo,
          origemTipo: ORIGEM_PEDIDO,
          origemId: id,
          usuarioId: usuario.id,
        });
      }
    }
    await tx.query(
      `UPDATE pedido_online SET status = 'CANCELADO', cancelado_em = now(), cancelado_motivo = $2, cancelado_por = $3,
                                estorno_pendente = estorno_pendente OR $4, atualizado_em = now()
        WHERE id = $1`,
      [id, motivo, usuario.id, estornar],
    );
    await registrarEvento(tx, id, p.status, 'CANCELADO', quem, estornar ? `${motivo} — estorno do pagamento pendente (Q-015)` : motivo);
  });
}

/**
 * Pix pela chave (gateway com confirmação manual; doc 32 item B): a loja viu o dinheiro no extrato e confirma.
 * Segue o MESMO caminho do aviso do gateway (confirmarPagamento), registrando quem confirmou. Idempotente.
 */
export async function confirmarPagamentoManual(
  banco: Banco,
  gateway: GatewayPagamento,
  pedidoId: string,
  usuario: UsuarioSessao,
): Promise<void> {
  if (!gateway.confirmacaoManual) {
    throw new ErroHttp(409, 'com o banco integrado, o pagamento é confirmado automaticamente pelo banco');
  }
  const p = await linhaPedido(banco, pedidoId);
  if (!p) throw new ErroHttp(404, 'pedido não encontrado');
  if (p.gateway !== gateway.nome || !p.cobranca_id) {
    throw new ErroHttp(409, 'este pedido não tem Pix pela chave para confirmar');
  }
  await confirmarPagamento(banco, gateway.nome, p.cobranca_id, { origem: 'USUARIO', usuarioId: usuario.id });
}

/** Id da cobrança do pedido: undefined = pedido não existe; null = ainda sem cobrança. */
export async function cobrancaIdDoPedido(db: Executor, codigo: string): Promise<string | null | undefined> {
  const [l] = await db.query<{ cobranca_id: string | null }>('SELECT cobranca_id FROM pedido_online WHERE id = $1', [codigo]);
  return l ? l.cobranca_id : undefined;
}
