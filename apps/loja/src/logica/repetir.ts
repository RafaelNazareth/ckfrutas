/**
 * "Pedir de novo" (IF-05, sem conta de cliente): o aparelho guarda os últimos pedidos com os itens e o preço pago;
 * repetir põe no carrinho o que ainda está à venda, com o preço ATUAL do catálogo, e conta o que saiu ou mudou.
 * O preço que vale é sempre o do servidor na hora do pedido; o guardado serve só para avisar a diferença.
 */
import type { ItemPedidoPublico, PedidoPublico, Unidade } from '@frutas/dominio';
import { definirQuantidade } from './carrinho.ts';
import type { ItemCarrinho, PedidoGuardado, ProdutoLoja } from './tipos.ts';

/** Quantos pedidos o aparelho lembra (os mais recentes). */
export const MAXIMO_PEDIDOS_GUARDADOS = 10;

export interface ItemGuardado {
  produtoId: string;
  nome: string;
  unidade: Unidade;
  quantidadeMilesimos: number;
  /** Preço pago naquele pedido (para avisar se mudou). */
  precoUnitarioCentavos: number;
}

export function itensParaGuardar(itens: readonly Pick<ItemPedidoPublico, 'produtoId' | 'nome' | 'unidade' | 'quantidadeMilesimos' | 'precoUnitarioCentavos'>[]): ItemGuardado[] {
  return itens.map((i) => ({
    produtoId: i.produtoId,
    nome: i.nome,
    unidade: i.unidade,
    quantidadeMilesimos: i.quantidadeMilesimos,
    precoUnitarioCentavos: i.precoUnitarioCentavos,
  }));
}

/** O que o aparelho guarda de um pedido recém-feito (resposta do servidor). */
export function pedidoParaGuardar(p: Pick<PedidoPublico, 'codigo' | 'numero' | 'criadoEm' | 'totalCentavos' | 'itens'>): PedidoGuardado {
  return { codigo: p.codigo, numero: p.numero, criadoEm: p.criadoEm, totalCentavos: p.totalCentavos, itens: itensParaGuardar(p.itens) };
}

/** Novo pedido no topo, sem repetir código, só os MAXIMO_PEDIDOS_GUARDADOS mais recentes. */
export function juntarPedidoGuardado(lista: readonly PedidoGuardado[], p: PedidoGuardado): PedidoGuardado[] {
  return [p, ...lista.filter((x) => x.codigo !== p.codigo)].slice(0, MAXIMO_PEDIDOS_GUARDADOS);
}

export interface MudancaPreco {
  nome: string;
  antesCentavos: number;
  agoraCentavos: number;
}

export interface ResultadoRepeticao {
  carrinho: ItemCarrinho[];
  /** Nomes (atuais) dos itens que foram para o carrinho. */
  adicionados: string[];
  /** Esgotados agora ou que saíram do site (nome do pedido antigo). */
  indisponiveis: string[];
  precoMudou: MudancaPreco[];
}

/**
 * Junta ao carrinho os itens de um pedido anterior que ainda estão DISPONIVEL. Se o item já está no carrinho, fica a
 * maior das quantidades (tocar duas vezes não dobra).
 */
export function repetirPedido(carrinho: readonly ItemCarrinho[], itens: readonly ItemGuardado[], produtos: readonly ProdutoLoja[]): ResultadoRepeticao {
  const porId = new Map(produtos.map((p) => [p.id, p]));
  let novo = [...carrinho];
  const r: ResultadoRepeticao = { carrinho: novo, adicionados: [], indisponiveis: [], precoMudou: [] };
  for (const i of itens) {
    const p = porId.get(i.produtoId);
    if (!p || p.situacao !== 'DISPONIVEL' || p.unidade !== i.unidade) {
      r.indisponiveis.push(p?.nome ?? i.nome);
      continue;
    }
    const atual = novo.find((x) => x.produtoId === p.id)?.quantidadeMilesimos ?? 0;
    novo = definirQuantidade(novo, p, Math.max(atual, i.quantidadeMilesimos));
    r.adicionados.push(p.nome);
    if (p.precoCentavos !== i.precoUnitarioCentavos) r.precoMudou.push({ nome: p.nome, antesCentavos: i.precoUnitarioCentavos, agoraCentavos: p.precoCentavos });
  }
  r.carrinho = novo;
  return r;
}

/** Aviso curto (rodapé) depois de repetir. */
export function resumoRepeticao(r: Pick<ResultadoRepeticao, 'adicionados' | 'indisponiveis' | 'precoMudou'>): string {
  const n = r.adicionados.length;
  if (n === 0) return 'Os itens desse pedido não estão disponíveis agora';
  let t = `${n} ${n === 1 ? 'item foi' : 'itens foram'} para o carrinho`;
  const extras: string[] = [];
  if (r.indisponiveis.length) extras.push(`${r.indisponiveis.length} ${r.indisponiveis.length === 1 ? 'saiu' : 'saíram'}`);
  if (r.precoMudou.length) extras.push(`${r.precoMudou.length} com preço novo`);
  if (extras.length) t += ` (${extras.join(', ')})`;
  return t;
}
