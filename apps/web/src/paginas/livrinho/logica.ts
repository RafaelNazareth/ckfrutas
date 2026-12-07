import type { Unidade } from '@frutas/dominio';

/** GET /api/livrinho (só produtos ativos, já em ordem de categoria e código). */
export interface ItemLivrinho {
  codigoCurto: number;
  eanLivrinho: string;
  nome: string;
  categoria: string | null;
  unidade: Unidade;
  precoCentavos: number;
  /** Foto do produto (se a API mandar); sem ela, a tela mostra as iniciais. */
  fotoUrl?: string | null;
}

export interface GrupoLivrinho {
  titulo: string;
  itens: ItemLivrinho[];
}

/** Agrupa mantendo a ordem em que a categoria aparece primeiro; sem categoria vai para "Outros". */
export function agruparPorCategoria(itens: readonly ItemLivrinho[]): GrupoLivrinho[] {
  const grupos = new Map<string, GrupoLivrinho>();
  for (const i of itens) {
    const titulo = i.categoria ?? 'Outros';
    let g = grupos.get(titulo);
    if (!g) grupos.set(titulo, (g = { titulo, itens: [] }));
    g.itens.push(i);
  }
  return [...grupos.values()];
}
