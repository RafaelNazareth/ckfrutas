import { useSyncExternalStore } from 'react';

/** Rotas com # (#/carrinho): o GitHub Pages não precisa de configuração para recarregar a página. */
export type Rota =
  | { nome: 'inicio' }
  | { nome: 'finalizar' }
  | { nome: 'pedido'; codigo: string }
  | { nome: 'pedidos' }
  | { nome: 'sobre' }
  | { nome: 'categoria'; slug: string }
  | { nome: 'busca'; termo: string };

export function lerRota(hash: string): Rota {
  const h = hash.replace(/^#\/?/, '');
  const [a, b] = h.split('/');
  // #/carrinho (link antigo) cai na vitrine e o App abre a gaveta do carrinho.
  if (a === 'finalizar') return { nome: 'finalizar' };
  if (a === 'pedidos') return { nome: 'pedidos' };
  if (a === 'sobre') return { nome: 'sobre' };
  if (a === 'c' && b) return { nome: 'categoria', slug: decodeURIComponent(b) };
  if (a === 'busca' && b) return { nome: 'busca', termo: decodeURIComponent(b) };
  if (a === 'pedido' && b) return { nome: 'pedido', codigo: decodeURIComponent(b) };
  return { nome: 'inicio' };
}

export function irPara(caminho: string): void {
  window.location.hash = caminho;
  window.scrollTo({ top: 0 });
}

function assinar(aviso: () => void) {
  window.addEventListener('hashchange', aviso);
  return () => window.removeEventListener('hashchange', aviso);
}

export function useRota(): Rota {
  const hash = useSyncExternalStore(assinar, () => window.location.hash);
  return lerRota(hash);
}
