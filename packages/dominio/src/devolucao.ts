import { ErroValorInvalido, type Centavos, type Milesimos } from './dinheiro.ts';
import { ehUnidade, UNIDADES, descreverQuantidade } from './unidades.ts';
import type { FormaPagamento } from './venda.ts';

/**
 * Devolução parcial no balcão (Q-015). Contas puras: a API busca a venda, as devoluções anteriores e grava.
 *
 * PROVISÓRIO (Q-015 — a cliente ainda não decidiu prazo, quem pode e como devolve o dinheiro):
 *  - devolve itens/quantidades de uma venda CONCLUÍDA; nunca mais do que foi vendido (somando devoluções anteriores);
 *  - o valor é o proporcional do subtotal do item, com o desconto da venda rateado (devolve o que o cliente pagou);
 *  - o dinheiro volta NO MESMO MEIO de pagamento, rateado pelo que ainda falta devolver de cada pagamento
 *    (fiado vira estorno do débito; dinheiro sai da gaveta do caixa aberto, se houver);
 *  - as contas são CUMULATIVAS: devolvendo tudo em partes, a soma fecha exatamente com o total da venda.
 */

export interface ItemDevolvivel {
  itemId: string;
  nome: string;
  unidade: string;
  quantidadeMilesimos: Milesimos;
  subtotalCentavos: Centavos;
  /** Já devolvido em devoluções anteriores. */
  devolvidoMilesimos: Milesimos;
}

export interface PagamentoDevolvivel {
  pagamentoId: string;
  forma: FormaPagamento;
  valorCentavos: Centavos;
  /** Já devolvido neste pagamento em devoluções anteriores. */
  devolvidoCentavos: Centavos;
}

export interface EntradaDevolucao {
  subtotalVendaCentavos: Centavos;
  totalVendaCentavos: Centavos;
  itens: readonly ItemDevolvivel[];
  pagamentos: readonly PagamentoDevolvivel[];
  pedido: readonly { itemId: string; quantidadeMilesimos: Milesimos }[];
}

export interface ResultadoDevolucao {
  /** Quanto volta para o cliente (já com o desconto rateado). */
  valorCentavos: Centavos;
  /** valorBrutoCentavos = parte do subtotal do item (antes do desconto), usada no relatório por produto. */
  itens: { itemId: string; quantidadeMilesimos: Milesimos; valorBrutoCentavos: Centavos }[];
  /** Só os pagamentos com valor > 0. */
  pagamentos: { pagamentoId: string; forma: FormaPagamento; valorCentavos: Centavos }[];
}

/** round(a × b / c) com inteiros, metade para cima (a, b ≥ 0; c > 0). */
function proporcao(a: number, b: number, c: number): number {
  return Math.floor((2 * a * b + c) / (2 * c));
}

/** Parte do subtotal do item correspondente a `q` milésimos devolvidos (acumulado). */
function brutoAcumulado(i: ItemDevolvivel, q: Milesimos): Centavos {
  if (q >= i.quantidadeMilesimos) return i.subtotalCentavos;
  return proporcao(i.subtotalCentavos, q, i.quantidadeMilesimos);
}

function liquidoAcumulado(e: EntradaDevolucao, bruto: Centavos): Centavos {
  if (e.subtotalVendaCentavos <= 0) return 0;
  if (bruto >= e.subtotalVendaCentavos) return e.totalVendaCentavos;
  return proporcao(bruto, e.totalVendaCentavos, e.subtotalVendaCentavos);
}

export function calcularDevolucao(e: EntradaDevolucao): ResultadoDevolucao {
  if (e.pedido.length === 0) throw new ErroValorInvalido('escolha pelo menos um item para devolver');
  const porId = new Map(e.itens.map((i) => [i.itemId, i]));
  const pedidoPorItem = new Map<string, Milesimos>();
  for (const p of e.pedido) {
    const item = porId.get(p.itemId);
    if (!item) throw new ErroValorInvalido('item não é desta venda');
    if (pedidoPorItem.has(p.itemId)) throw new ErroValorInvalido(`${item.nome}: item repetido na devolução`);
    if (!Number.isSafeInteger(p.quantidadeMilesimos) || p.quantidadeMilesimos <= 0) {
      throw new ErroValorInvalido(`${item.nome}: a quantidade devolvida deve ser maior que zero`);
    }
    if (ehUnidade(item.unidade) && !UNIDADES[item.unidade].fracionavel && p.quantidadeMilesimos % 1000 !== 0) {
      throw new ErroValorInvalido(`${item.nome}: "${UNIDADES[item.unidade].rotulo}" só aceita quantidade inteira`);
    }
    const resta = item.quantidadeMilesimos - item.devolvidoMilesimos;
    if (resta <= 0) throw new ErroValorInvalido(`${item.nome}: já foi todo devolvido`);
    if (p.quantidadeMilesimos > resta) {
      const texto = ehUnidade(item.unidade) ? descreverQuantidade(item.unidade, resta) : String(resta);
      throw new ErroValorInvalido(`${item.nome}: só dá para devolver ${texto} (o resto já foi devolvido ou não foi vendido)`);
    }
    pedidoPorItem.set(p.itemId, p.quantidadeMilesimos);
  }

  let brutoAntes = 0;
  let brutoDepois = 0;
  const itens: ResultadoDevolucao['itens'] = [];
  for (const i of e.itens) {
    const antes = brutoAcumulado(i, i.devolvidoMilesimos);
    const q = pedidoPorItem.get(i.itemId) ?? 0;
    const depois = brutoAcumulado(i, i.devolvidoMilesimos + q);
    brutoAntes += antes;
    brutoDepois += depois;
    if (q > 0) itens.push({ itemId: i.itemId, quantidadeMilesimos: q, valorBrutoCentavos: depois - antes });
  }
  // Mantém a ordem do pedido (a tela mostra como a pessoa escolheu).
  itens.sort((a, b) => e.pedido.findIndex((p) => p.itemId === a.itemId) - e.pedido.findIndex((p) => p.itemId === b.itemId));

  const valorCentavos = liquidoAcumulado(e, brutoDepois) - liquidoAcumulado(e, brutoAntes);
  return { valorCentavos, itens, pagamentos: ratearPagamentos(e.pagamentos, valorCentavos) };
}

/** Rateia `valor` pelo que falta devolver de cada pagamento; sobra de arredondamento vai, em ordem, para quem ainda cabe. */
function ratearPagamentos(pagamentos: readonly PagamentoDevolvivel[], valor: Centavos): ResultadoDevolucao['pagamentos'] {
  const restantes = pagamentos.map((p) => Math.max(0, p.valorCentavos - p.devolvidoCentavos));
  const totalRestante = restantes.reduce((s, r) => s + r, 0);
  if (valor <= 0) return [];
  if (valor > totalRestante) {
    throw new ErroValorInvalido('o valor a devolver passa do que ainda falta devolver nos pagamentos desta venda');
  }
  const partes = restantes.map((r) => Math.floor((valor * r) / totalRestante));
  let sobra = valor - partes.reduce((s, x) => s + x, 0);
  for (let k = 0; sobra > 0 && k < partes.length; k++) {
    const cabe = Math.min(sobra, restantes[k]! - partes[k]!);
    partes[k] = partes[k]! + cabe;
    sobra -= cabe;
  }
  return pagamentos
    .map((p, k) => ({ pagamentoId: p.pagamentoId, forma: p.forma, valorCentavos: partes[k]! }))
    .filter((p) => p.valorCentavos > 0);
}
