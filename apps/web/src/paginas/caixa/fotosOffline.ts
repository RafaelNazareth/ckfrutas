/**
 * Pré-aquecimento das fotos do caixa: baixa, em ociosidade e aos poucos, as fotos do catálogo. Com o app
 * instalado (build), o service worker guarda cada uma no cache `fotos-produtos` (CacheFirst, vite.config.ts) e os
 * botões abrem com foto mesmo sem internet. Em `npm run dev` (sem service worker) só aquece o cache HTTP.
 */
const LOTE = 6;

/** URLs já pedidas nesta aba: não pede de novo quando o catálogo é conferido a cada 30 s. */
const jaPedidas = new Set<string>();

type Ocioso = (fn: () => void) => void;
const quandoOcioso: Ocioso =
  typeof window !== 'undefined' && 'requestIdleCallback' in window
    ? (fn) => window.requestIdleCallback(fn, { timeout: 3000 })
    : (fn) => setTimeout(fn, 200);

function baixar(url: string): Promise<void> {
  return new Promise((resolver) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = img.onerror = () => resolver();
    img.src = url;
  });
}

export function preaquecerFotos(urls: readonly string[]): void {
  if (typeof Image === 'undefined') return;
  const fila = urls.filter((u) => !jaPedidas.has(u));
  if (fila.length === 0) return;
  for (const u of fila) jaPedidas.add(u);

  const proximoLote = () => {
    // Sem internet não adianta: devolve à fila para a próxima conferência do catálogo.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      for (const u of fila) jaPedidas.delete(u);
      return;
    }
    const lote = fila.splice(0, LOTE);
    if (lote.length === 0) return;
    void Promise.all(lote.map(baixar)).then(() => quandoOcioso(proximoLote));
  };
  quandoOcioso(proximoLote);
}
