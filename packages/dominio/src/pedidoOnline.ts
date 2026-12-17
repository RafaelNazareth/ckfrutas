import { ErroValorInvalido, type Centavos, type Milesimos } from './dinheiro.ts';
import { calcularTaxaEntrega } from './entrega.ts';
import type { Unidade } from './unidades.ts';

/**
 * Pedido da loja online (site). Regras puras compartilhadas por API, site e retaguarda.
 * Fluxo (doc 20 §3.2): pedido → reserva do estoque → pagamento confirmado no gateway → baixa (VENDA_ONLINE)
 * → loja separa → entrega/retirada. O estoque é o MESMO do caixa.
 * Várias regras são PROVISÓRIAS (marcadas com a pergunta pendente).
 */

export const STATUS_PEDIDO = [
  'AGUARDANDO_PAGAMENTO',
  'PAGO',
  'SEPARANDO',
  'A_CAMINHO',
  'PRONTO_RETIRADA',
  'ENTREGUE',
  'CANCELADO',
  'EXPIRADO',
] as const;
export type StatusPedido = (typeof STATUS_PEDIDO)[number];

export type TipoEntrega = 'RETIRADA' | 'ENTREGA';
export type FormaPagamentoOnline = 'PIX' | 'CARTAO';

/** PROVISÓRIO (Q-010 / RN-RES-02): quanto tempo o estoque fica reservado esperando o pagamento. */
export const PRAZO_RESERVA_MINUTOS = 30;

/**
 * PROVISÓRIO (Q-040 / D-12): ainda não há serviço que mede a distância do endereço.
 * Até lá a taxa usa esta distância padrão e a loja confere no painel de pedidos.
 */
export const DISTANCIA_PADRAO_ENTREGA_KM = 4;

export function taxaEntregaProvisoria(tipo: TipoEntrega): Centavos {
  if (tipo === 'RETIRADA') return 0;
  const r = calcularTaxaEntrega(DISTANCIA_PADRAO_ENTREGA_KM, 'VAREJO');
  return r.situacao === 'COBRAR' ? r.taxa : 0;
}

/** Limites de um pedido do site (proteção contra abuso; ajustar com a cliente). */
export const MAXIMO_ITENS_PEDIDO = 60;
export const MAXIMO_QUANTIDADE_ITEM: Milesimos = 50_000;

/** Próximos status que a LOJA pode escolher no painel (pagamento e expiração são do sistema). */
export function proximosStatusDaLoja(atual: StatusPedido, entrega: TipoEntrega): StatusPedido[] {
  switch (atual) {
    case 'AGUARDANDO_PAGAMENTO':
      return ['CANCELADO'];
    case 'PAGO':
      return ['SEPARANDO', 'CANCELADO'];
    case 'SEPARANDO':
      return entrega === 'ENTREGA' ? ['A_CAMINHO', 'CANCELADO'] : ['PRONTO_RETIRADA', 'CANCELADO'];
    case 'A_CAMINHO':
    case 'PRONTO_RETIRADA':
      return ['ENTREGUE'];
    default:
      return [];
  }
}

export function validarMudancaStatus(atual: StatusPedido, novo: StatusPedido, entrega: TipoEntrega): void {
  if (!proximosStatusDaLoja(atual, entrega).includes(novo)) {
    throw new ErroValorInvalido(`não é possível passar o pedido de ${ROTULO_STATUS_PEDIDO[atual]} para ${ROTULO_STATUS_PEDIDO[novo]}`);
  }
}

/** Status em que o estoque está RESERVADO (ainda não baixado). */
export function reservaAtiva(s: StatusPedido): boolean {
  return s === 'AGUARDANDO_PAGAMENTO';
}

/** Status em que o estoque já foi BAIXADO (VENDA_ONLINE). Cancelar daqui devolve ao estoque. */
export function estoqueBaixado(s: StatusPedido): boolean {
  return s === 'PAGO' || s === 'SEPARANDO' || s === 'A_CAMINHO' || s === 'PRONTO_RETIRADA' || s === 'ENTREGUE';
}

export const ROTULO_STATUS_PEDIDO: Record<StatusPedido, string> = {
  AGUARDANDO_PAGAMENTO: 'Aguardando pagamento',
  PAGO: 'Pago, a separar',
  SEPARANDO: 'Separando',
  A_CAMINHO: 'Saiu para entrega',
  PRONTO_RETIRADA: 'Pronto para retirar',
  ENTREGUE: 'Entregue',
  CANCELADO: 'Cancelado',
  EXPIRADO: 'Pagamento não feito (expirou)',
};

// ---------- contrato público (API ↔ site) ----------

export interface NovoPedidoOnline {
  /** Gerado pelo site (UUID): reenviar o mesmo pedido não duplica. */
  idempotencia: string;
  cliente: { nome: string; telefone: string };
  entrega: { tipo: 'RETIRADA' } | { tipo: 'ENTREGA'; endereco: string };
  pagamento: FormaPagamentoOnline;
  observacao?: string;
  itens: { produtoId: string; quantidadeMilesimos: Milesimos }[];
  /** Código de cupom de desconto (doc 32 item K). */
  cupom?: string;
}

export interface ItemPedidoPublico {
  produtoId: string;
  nome: string;
  icone: string | null;
  /** Foto ATUAL do produto ('/api/loja/fotos/<id>', relativa à API), ou null. */
  fotoUrl?: string | null;
  unidade: Unidade;
  quantidadeMilesimos: Milesimos;
  precoUnitarioCentavos: Centavos;
  totalCentavos: Centavos;
}

export interface PedidoPublico {
  /** Código secreto do pedido (UUID): quem tem o link acompanha. */
  codigo: string;
  numero: number;
  criadoEm: string;
  status: StatusPedido;
  cliente: { nome: string };
  entrega: { tipo: TipoEntrega; endereco: string | null; taxaCentavos: Centavos };
  pagamento: FormaPagamentoOnline;
  itens: ItemPedidoPublico[];
  subtotalCentavos: Centavos;
  /** Desconto do cupom (só sobre os produtos). total = subtotal − desconto + taxa. */
  descontoCentavos: Centavos;
  cupom: string | null;
  totalCentavos: Centavos;
  temItemPorPeso: boolean;
  /** Até quando a reserva espera o pagamento (só em AGUARDANDO_PAGAMENTO). */
  reservaAte: string | null;
}

export type CobrancaPublica =
  | {
      gateway: string;
      tipo: 'PIX';
      copiaECola: string;
      expiraEm: string;
      simulada: boolean;
      /** Pix pela chave da loja (doc 32, item B): quem confirma o recebimento é a loja, no painel. */
      confirmacaoManual?: boolean;
    }
  | { gateway: string; tipo: 'CARTAO'; urlPagamento: string | null; simulada: boolean }
  /**
   * Página de pagamento do gateway (InfinitePay): o cliente escolhe Pix ou cartão LÁ; a loja nunca vê o cartão.
   * `forma` é só a escolha feita no site, para o texto da tela.
   */
  | { gateway: string; tipo: 'LINK'; urlPagamento: string; forma: 'PIX' | 'CARTAO'; simulada: false };

/** Validação do corpo do POST /api/loja/pedidos (antes de olhar o banco). */
export function validarNovoPedido(p: NovoPedidoOnline): void {
  if (!p || typeof p !== 'object') throw new ErroValorInvalido('pedido inválido');
  // UUID aleatório (o site usa crypto.randomUUID): a chave devolve o pedido já criado, então não pode ser adivinhável.
  if (typeof p.idempotencia !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.idempotencia)) {
    throw new ErroValorInvalido('identificador do pedido inválido');
  }
  const nome = p.cliente?.nome?.trim?.() ?? '';
  if (!nome || nome.length > 120) throw new ErroValorInvalido('informe o nome');
  const digitos = String(p.cliente?.telefone ?? '').replace(/\D/g, '');
  if (digitos.length < 10 || digitos.length > 11) throw new ErroValorInvalido('informe o WhatsApp com DDD');
  if (p.entrega?.tipo === 'ENTREGA') {
    const e = p.entrega.endereco?.trim?.() ?? '';
    if (!e || e.length > 300) throw new ErroValorInvalido('informe o endereço de entrega');
  } else if (p.entrega?.tipo !== 'RETIRADA') {
    throw new ErroValorInvalido('escolha retirada ou entrega');
  }
  if (p.pagamento !== 'PIX' && p.pagamento !== 'CARTAO') throw new ErroValorInvalido('escolha Pix ou cartão');
  if ((p.observacao ?? '').length > 500) throw new ErroValorInvalido('observação muito longa');
  if (p.cupom !== undefined && p.cupom !== null && (typeof p.cupom !== 'string' || p.cupom.length > 30)) {
    throw new ErroValorInvalido('cupom inválido');
  }
  if (!Array.isArray(p.itens) || p.itens.length === 0) throw new ErroValorInvalido('o carrinho está vazio');
  if (p.itens.length > MAXIMO_ITENS_PEDIDO) throw new ErroValorInvalido('itens demais no pedido');
  const vistos = new Set<string>();
  for (const i of p.itens) {
    if (typeof i?.produtoId !== 'string' || !i.produtoId) throw new ErroValorInvalido('produto inválido');
    // Mesmo UUID em caixa diferente é o mesmo produto (senão reservaria o saldo duas vezes).
    const chave = i.produtoId.toLowerCase();
    if (vistos.has(chave)) throw new ErroValorInvalido('produto repetido no pedido');
    vistos.add(chave);
    if (!Number.isSafeInteger(i.quantidadeMilesimos) || i.quantidadeMilesimos <= 0 || i.quantidadeMilesimos > MAXIMO_QUANTIDADE_ITEM) {
      throw new ErroValorInvalido('quantidade inválida');
    }
  }
}
