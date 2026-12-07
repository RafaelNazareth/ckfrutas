import type { ProdutoLoja } from './tipos.ts';

const normalizar = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/** Busca sem acento e por categoria; disponíveis primeiro, esgotados no fim (continuam visíveis: opção C da cliente). */
export function filtrarProdutos(produtos: readonly ProdutoLoja[], termo: string, categoria: string | null): ProdutoLoja[] {
  const t = normalizar(termo);
  return produtos
    .filter((p) => (categoria === null || p.categoria === categoria) && (!t || normalizar(p.nome).includes(t)))
    .sort((a, b) => Number(a.situacao === 'ESGOTADO') - Number(b.situacao === 'ESGOTADO'));
}

export interface Corredor {
  categoria: string;
  produtos: ProdutoLoja[];
}

/** Vitrine por "corredor" (categoria), na ordem do catálogo, como num supermercado. Corredor vazio não aparece. */
export function corredores(produtos: readonly ProdutoLoja[], ordem: readonly string[]): Corredor[] {
  const grupos = new Map<string, ProdutoLoja[]>();
  for (const c of ordem) grupos.set(c, []);
  for (const p of produtos) {
    const c = p.categoria ?? 'Outros';
    if (!grupos.has(c)) grupos.set(c, []);
    grupos.get(c)!.push(p);
  }
  return [...grupos].filter(([, ps]) => ps.length > 0).map(([categoria, ps]) => ({ categoria, produtos: ps }));
}

/** "Ovos e outros" → "ovos-e-outros" (endereço da página da categoria: #/c/ovos-e-outros). */
export function slugCategoria(c: string): string {
  return normalizar(c).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function categoriaDoSlug(slug: string, categorias: readonly string[]): string | null {
  return categorias.find((c) => slugCategoria(c) === slug) ?? null;
}

const esgotadoNoFim = (a: ProdutoLoja, b: ProdutoLoja) => Number(a.situacao === 'ESGOTADO') - Number(b.situacao === 'ESGOTADO');

/**
 * Sugestões enquanto a pessoa digita: nome que começa com o termo, depois palavra do nome que começa
 * com o termo, depois qualquer trecho. Disponíveis antes de esgotados. Sem acento.
 */
export function sugestoes(produtos: readonly ProdutoLoja[], termo: string, limite = 6): ProdutoLoja[] {
  const t = normalizar(termo);
  if (!t) return [];
  const nota = (p: ProdutoLoja) => {
    const n = normalizar(p.nome);
    if (n.startsWith(t)) return 0;
    if (n.split(/[^a-z0-9]+/).some((palavra) => palavra.startsWith(t))) return 1;
    return n.includes(t) ? 2 : -1;
  };
  return produtos
    .map((p, i) => ({ p, n: nota(p), i }))
    .filter((x) => x.n >= 0)
    .sort((a, b) => esgotadoNoFim(a.p, b.p) || a.n - b.n || a.i - b.i)
    .slice(0, limite)
    .map((x) => x.p);
}

export type Ordem = 'relevancia' | 'menor-preco' | 'maior-preco' | 'nome';

export const ROTULO_ORDEM: Record<Ordem, string> = {
  relevancia: 'Mais procurados',
  'menor-preco': 'Menor preço',
  'maior-preco': 'Maior preço',
  nome: 'Nome (A a Z)',
};

/** Ordena para a página de categoria/busca. Esgotado fica sempre no fim. Não altera a lista recebida. */
export function ordenarProdutos(produtos: readonly ProdutoLoja[], ordem: Ordem): ProdutoLoja[] {
  const comparar: Record<Ordem, (a: ProdutoLoja, b: ProdutoLoja) => number> = {
    relevancia: () => 0,
    'menor-preco': (a, b) => a.precoCentavos - b.precoCentavos,
    'maior-preco': (a, b) => b.precoCentavos - a.precoCentavos,
    nome: (a, b) => a.nome.localeCompare(b.nome, 'pt-BR'),
  };
  return [...produtos].sort((a, b) => esgotadoNoFim(a, b) || comparar[ordem](a, b));
}
