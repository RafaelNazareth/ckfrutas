/**
 * Carrinho da loja online (puro, sem React). Usa as mesmas contas do caixa (@frutas/dominio: totalItem).
 * Venda por peso no site ainda é pergunta aberta (Q-023): aqui o cliente escolhe de 0,5 em 0,5 kg e o valor é estimado.
 */
import { totalItem, UNIDADES } from '@frutas/dominio';
import type { ItemCarrinho, ProdutoLoja } from './tipos.ts';

export const MAXIMO_POR_ITEM = 50_000; // 50 kg ou 50 unidades

export function passoDe(p: Pick<ProdutoLoja, 'fracionavel'>): number {
  return p.fracionavel ? 500 : 1000;
}

export function quantidadeInicial(_p: Pick<ProdutoLoja, 'fracionavel'>): number {
  return 1000;
}

export function textoQuantidade(p: Pick<ProdutoLoja, 'unidade'>, milesimos: number): string {
  const numero = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 }).format(milesimos / 1000);
  return `${numero} ${UNIDADES[p.unidade].abreviacao}`;
}

/** +1 / −1 passo. Abaixo do mínimo, o item sai do carrinho. Esgotado não entra. */
export function alterarQuantidade(carrinho: readonly ItemCarrinho[], p: ProdutoLoja, direcao: 1 | -1): ItemCarrinho[] {
  const atual = carrinho.find((i) => i.produtoId === p.id);
  if (!atual) {
    if (direcao < 0 || p.situacao === 'ESGOTADO') return [...carrinho];
    return [...carrinho, { produtoId: p.id, quantidadeMilesimos: quantidadeInicial(p) }];
  }
  const nova = Math.min(MAXIMO_POR_ITEM, atual.quantidadeMilesimos + direcao * passoDe(p));
  if (nova < passoDe(p)) return carrinho.filter((i) => i.produtoId !== p.id);
  return carrinho.map((i) => (i.produtoId === p.id ? { ...i, quantidadeMilesimos: nova } : i));
}

export interface LinhaCarrinho {
  produto: ProdutoLoja;
  quantidadeMilesimos: number;
  totalCentavos: number;
}

/** Junta o carrinho com o catálogo atual. Some o que saiu do catálogo ou esgotou. */
export function linhasDoCarrinho(carrinho: readonly ItemCarrinho[], produtos: readonly ProdutoLoja[]): LinhaCarrinho[] {
  const porId = new Map(produtos.map((p) => [p.id, p]));
  const linhas: LinhaCarrinho[] = [];
  for (const i of carrinho) {
    const produto = porId.get(i.produtoId);
    if (!produto || produto.situacao === 'ESGOTADO') continue;
    linhas.push({
      produto,
      quantidadeMilesimos: i.quantidadeMilesimos,
      totalCentavos: totalItem({ unidade: produto.unidade, quantidadeMilesimos: i.quantidadeMilesimos, precoUnitarioCentavos: produto.precoCentavos }),
    });
  }
  return linhas;
}

export function subtotal(linhas: readonly LinhaCarrinho[]): number {
  return linhas.reduce((s, l) => s + l.totalCentavos, 0);
}

/** Janela do produto: o cliente escolhe a quantidade e confirma de uma vez. Arredonda para o passo; 0 tira do carrinho. */
export function definirQuantidade(carrinho: readonly ItemCarrinho[], p: ProdutoLoja, milesimos: number): ItemCarrinho[] {
  const passo = passoDe(p);
  const q = Math.min(MAXIMO_POR_ITEM, Math.floor(Math.max(0, milesimos) / passo) * passo);
  const sem = carrinho.filter((i) => i.produtoId !== p.id);
  if (q <= 0 || p.situacao === 'ESGOTADO') return sem;
  return carrinho.some((i) => i.produtoId === p.id)
    ? carrinho.map((i) => (i.produtoId === p.id ? { ...i, quantidadeMilesimos: q } : i))
    : [...carrinho, { produtoId: p.id, quantidadeMilesimos: q }];
}

/**
 * "Peça de novo": põe no carrinho os itens de um pedido anterior que ainda estão à venda.
 * Se o item já está no carrinho, fica a maior quantidade (nunca diminui o que a pessoa escolheu).
 */
export function repetirItens(
  carrinho: readonly ItemCarrinho[],
  itens: readonly ItemCarrinho[],
  produtos: readonly ProdutoLoja[],
): { carrinho: ItemCarrinho[]; adicionados: number; indisponiveis: number } {
  const porId = new Map(produtos.map((p) => [p.id, p]));
  let novo = [...carrinho];
  let adicionados = 0;
  let indisponiveis = 0;
  for (const i of itens) {
    const p = porId.get(i.produtoId);
    if (!p || p.situacao === 'ESGOTADO') {
      indisponiveis++;
      continue;
    }
    const atual = novo.find((x) => x.produtoId === p.id)?.quantidadeMilesimos ?? 0;
    novo = definirQuantidade(novo, p, Math.max(atual, i.quantidadeMilesimos));
    adicionados++;
  }
  return { carrinho: novo, adicionados, indisponiveis };
}

/** "Leve também" no carrinho: disponíveis, com foto, fora do carrinho, alternando as categorias. */
export function sugestoesParaCarrinho(produtos: readonly ProdutoLoja[], carrinho: readonly ItemCarrinho[], limite = 6): ProdutoLoja[] {
  const noCarrinho = new Set(carrinho.map((i) => i.produtoId));
  const filas = new Map<string, ProdutoLoja[]>();
  for (const p of produtos) {
    if (noCarrinho.has(p.id) || p.situacao === 'ESGOTADO' || !p.fotoUrl) continue;
    const c = p.categoria ?? '';
    filas.set(c, [...(filas.get(c) ?? []), p]);
  }
  const r: ProdutoLoja[] = [];
  const listas = [...filas.values()];
  for (let rodada = 0; r.length < limite && listas.some((l) => l.length > rodada); rodada++) {
    for (const l of listas) if (l[rodada] && r.length < limite) r.push(l[rodada]!);
  }
  return r;
}
