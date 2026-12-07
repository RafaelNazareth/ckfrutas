/**
 * Teclas rápidas do caixa (doc 18 §18.2/§18.3): botões grandes para itens sem código de barras (frutas soltas),
 * agrupados por categoria. Tocar no botão = digitar o código do produto. Sem React, para dar para testar.
 */
import { UNIDADES } from '@frutas/dominio';
import { formatarDinheiro } from '../../formatos.ts';
import type { ProdutoCaixa } from './tipos.ts';

/** Grupo para produto sem categoria. Fica sempre por último. */
export const GRUPO_SEM_CATEGORIA = 'Outros';

export interface GrupoTeclas {
  categoria: string;
  produtos: ProdutoCaixa[];
}

/**
 * Só produtos com `botaoCaixa: true` (ausente = false, catálogo antigo guardado). Categorias em ordem alfabética
 * ("Outros" por último); dentro do grupo, por nome. Grupos vazios não aparecem.
 */
export function montarTeclasRapidas(produtos: readonly ProdutoCaixa[]): GrupoTeclas[] {
  const grupos = new Map<string, ProdutoCaixa[]>();
  for (const p of produtos) {
    if (p.botaoCaixa !== true) continue;
    const categoria = p.categoriaNome?.trim() || GRUPO_SEM_CATEGORIA;
    const lista = grupos.get(categoria) ?? [];
    lista.push(p);
    grupos.set(categoria, lista);
  }
  return [...grupos.entries()]
    .sort(([a], [b]) => {
      if (a === GRUPO_SEM_CATEGORIA) return 1;
      if (b === GRUPO_SEM_CATEGORIA) return -1;
      return a.localeCompare(b, 'pt-BR');
    })
    .map(([categoria, lista]) => ({
      categoria,
      produtos: lista.sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR') || x.codigoCurto - y.codigoCurto),
    }));
}

/** Aba a mostrar: a escolhida, se ainda existir; senão a primeira. null = nenhuma tecla rápida. */
export function abaValida(grupos: readonly GrupoTeclas[], escolhida: string | null): string | null {
  if (grupos.length === 0) return null;
  if (escolhida && grupos.some((g) => g.categoria === escolhida)) return escolhida;
  return grupos[0]!.categoria;
}

/** Mesmo limite do cache `fotos-produtos` do service worker (vite.config.ts). */
export const MAX_FOTOS_GUARDADAS = 400;

/**
 * Fotos a baixar em segundo plano para o caixa abrir os botões sem internet depois (o service worker guarda).
 * Teclas rápidas primeiro (são as que aparecem na tela), depois o resto do catálogo; sem repetir, até `limite`.
 */
export function fotosParaPreaquecer(produtos: readonly ProdutoCaixa[], limite: number = MAX_FOTOS_GUARDADAS): string[] {
  const urls = new Set<string>();
  const ordenados = [...produtos.filter((p) => p.botaoCaixa === true), ...produtos.filter((p) => p.botaoCaixa !== true)];
  for (const p of ordenados) {
    const url = p.fotoUrl?.trim();
    if (url) urls.add(url);
    if (urls.size >= limite) break;
  }
  return [...urls];
}

/** "R$ 6,99/kg", "R$ 3,50/un". */
export function precoPorUnidade(p: Pick<ProdutoCaixa, 'precoCentavos' | 'unidade'>): string {
  return `${formatarDinheiro(p.precoCentavos)}/${UNIDADES[p.unidade].abreviacao}`;
}
