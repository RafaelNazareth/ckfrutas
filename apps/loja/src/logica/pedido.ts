/**
 * Pedido da loja online, lado do site (puro). Quem decide preço, estoque, taxa e status é o SERVIDOR
 * (@frutas/dominio/pedidoOnline + apps/api). Aqui: validar o formulário, montar o envio e mostrar o andamento.
 * O "servidor de demonstração" (sem API, GitHub Pages) imita a API com as mesmas regras do dominio.
 */
import {
  ErroValorInvalido,
  PRAZO_RESERVA_MINUTOS,
  taxaEntregaProvisoria,
  totalItem,
  validarNovoPedido,
  type NovoPedidoOnline,
  type PedidoPublico,
  type StatusPedido,
} from '@frutas/dominio';
import type { FormaPagamentoOnline, ItemCarrinho, ProdutoLoja } from './tipos.ts';

export interface DadosPedido {
  nome: string;
  telefone: string;
  entrega: 'RETIRADA' | 'ENTREGA';
  endereco: string;
  pagamento: FormaPagamentoOnline;
  observacao: string;
}

export type ErrosDados = Partial<Record<'nome' | 'telefone' | 'endereco', string>>;

export function validarDados(d: DadosPedido): ErrosDados {
  const erros: ErrosDados = {};
  if (!d.nome.trim()) erros.nome = 'Informe seu nome';
  const digitos = d.telefone.replace(/\D/g, '');
  if (digitos.length < 10 || digitos.length > 11) erros.telefone = 'Informe o WhatsApp com DDD, ex.: (11) 98888-7777';
  if (d.entrega === 'ENTREGA' && !d.endereco.trim()) erros.endereco = 'Informe o endereço de entrega';
  return erros;
}

/** O site manda só produto e quantidade: o preço quem põe é o servidor. */
export function montarNovoPedido(d: DadosPedido, carrinho: readonly ItemCarrinho[], idempotencia: string): NovoPedidoOnline {
  const novo: NovoPedidoOnline = {
    idempotencia,
    cliente: { nome: d.nome.trim(), telefone: d.telefone.trim() },
    entrega: d.entrega === 'ENTREGA' ? { tipo: 'ENTREGA', endereco: d.endereco.trim() } : { tipo: 'RETIRADA' },
    pagamento: d.pagamento,
    itens: carrinho.map((i) => ({ produtoId: i.produtoId, quantidadeMilesimos: i.quantidadeMilesimos })),
  };
  if (d.observacao.trim()) novo.observacao = d.observacao.trim();
  validarNovoPedido(novo);
  return novo;
}

/** Taxa mostrada antes de enviar (o servidor recalcula com a mesma regra). */
export const taxaPrevista = taxaEntregaProvisoria;

// ---------- andamento (tela do comprador) ----------

function sequencia(entrega: 'RETIRADA' | 'ENTREGA'): StatusPedido[] {
  return entrega === 'ENTREGA'
    ? ['AGUARDANDO_PAGAMENTO', 'PAGO', 'SEPARANDO', 'A_CAMINHO', 'ENTREGUE']
    : ['AGUARDANDO_PAGAMENTO', 'PAGO', 'SEPARANDO', 'PRONTO_RETIRADA', 'ENTREGUE'];
}

const ROTULO_COMPRADOR: Record<StatusPedido, string> = {
  AGUARDANDO_PAGAMENTO: 'Pedido feito',
  PAGO: 'Pagamento confirmado',
  SEPARANDO: 'Loja separando',
  A_CAMINHO: 'Saiu para entrega',
  PRONTO_RETIRADA: 'Pronto para retirar',
  ENTREGUE: 'Entregue',
  CANCELADO: 'Pedido cancelado',
  EXPIRADO: 'Pagamento não feito a tempo',
};

export function rotuloStatus(s: StatusPedido): string {
  return ROTULO_COMPRADOR[s];
}

export function etapasDoPedido(p: Pick<PedidoPublico, 'status' | 'entrega'>): { status: StatusPedido; rotulo: string; feito: boolean; atual: boolean }[] {
  const s = sequencia(p.entrega.tipo);
  const i = s.indexOf(p.status);
  return s.map((status, n) => ({ status, rotulo: ROTULO_COMPRADOR[status], feito: i >= 0 && n <= i, atual: n === i }));
}

export function pedidoEncerrado(s: StatusPedido): boolean {
  return s === 'ENTREGUE' || s === 'CANCELADO' || s === 'EXPIRADO';
}

// ---------- "servidor" da demonstração (sem API) ----------

/** Monta o pedido como a API montaria (preço do catálogo, taxa provisória, reserva). */
export function criarPedidoDemo(novo: NovoPedidoOnline, produtos: readonly ProdutoLoja[], numero: number, agoraIso: string): PedidoPublico {
  validarNovoPedido(novo);
  const porId = new Map(produtos.map((p) => [p.id, p]));
  const itens = novo.itens.map((i) => {
    const p = porId.get(i.produtoId);
    if (!p || p.situacao === 'ESGOTADO') throw new ErroValorInvalido(`${p?.nome ?? 'um produto'} esgotou`);
    return {
      produtoId: p.id,
      nome: p.nome,
      icone: p.icone,
      fotoUrl: p.fotoUrl,
      unidade: p.unidade,
      quantidadeMilesimos: i.quantidadeMilesimos,
      precoUnitarioCentavos: p.precoCentavos,
      totalCentavos: totalItem({ unidade: p.unidade, quantidadeMilesimos: i.quantidadeMilesimos, precoUnitarioCentavos: p.precoCentavos }),
    };
  });
  const subtotalCentavos = itens.reduce((s, i) => s + i.totalCentavos, 0);
  const taxa = taxaEntregaProvisoria(novo.entrega.tipo);
  return {
    codigo: novo.idempotencia,
    numero,
    criadoEm: agoraIso,
    status: 'AGUARDANDO_PAGAMENTO',
    cliente: { nome: novo.cliente.nome },
    entrega: { tipo: novo.entrega.tipo, endereco: novo.entrega.tipo === 'ENTREGA' ? novo.entrega.endereco : null, taxaCentavos: taxa },
    pagamento: novo.pagamento,
    itens,
    subtotalCentavos,
    // A demonstração sem API não tem cupons (a API no navegador tem).
    descontoCentavos: 0,
    cupom: null,
    totalCentavos: subtotalCentavos + taxa,
    temItemPorPeso: itens.some((i) => porId.get(i.produtoId)!.fracionavel),
    reservaAte: new Date(Date.parse(agoraIso) + PRAZO_RESERVA_MINUTOS * 60_000).toISOString(),
  };
}

/** Demonstração: avança como se a loja estivesse mexendo no painel. */
export function avancarDemo(p: PedidoPublico): PedidoPublico {
  const s = sequencia(p.entrega.tipo);
  const i = s.indexOf(p.status);
  if (i < 0) return p;
  const status = s[Math.min(s.length - 1, i + 1)]!;
  return { ...p, status, reservaAte: status === 'AGUARDANDO_PAGAMENTO' ? p.reservaAte : null };
}

/** Contagem regressiva da reserva enquanto o cliente paga o Pix ("24:30"). */
export function tempoParaPagar(reservaAte: string, agoraMs: number): { texto: string; acabou: boolean } {
  const resta = Math.max(0, Math.floor((Date.parse(reservaAte) - agoraMs) / 1000));
  const mm = String(Math.floor(resta / 60)).padStart(2, '0');
  const ss = String(resta % 60).padStart(2, '0');
  return { texto: `${mm}:${ss}`, acabou: resta === 0 };
}

/** (11) 98888-7777 enquanto a pessoa digita. Só formata; a validação continua em validarDados. */
export function mascaraTelefone(texto: string): string {
  const d = texto.replace(/\D/g, '').slice(0, 11);
  if (!d) return '';
  if (d.length <= 2) return `(${d}`;
  const ddd = d.slice(0, 2);
  const resto = d.slice(2);
  if (resto.length <= 4) return `(${ddd}) ${resto}`;
  const corte = d.length === 11 ? 5 : 4;
  return `(${ddd}) ${resto.slice(0, corte)}-${resto.slice(corte)}`;
}
