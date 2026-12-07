/**
 * Modo claro / escuro (07/12/2026, pedido do Rafael: "o usuário escolhe").
 *
 * - A escolha fica no aparelho (localStorage `ckfrutas.tema`). É a MESMA chave do site (apps/loja): no mesmo
 *   endereço (ex.: GitHub Pages) escolher num vale para o outro.
 * - Sem escolha, segue o sistema operacional (prefers-color-scheme).
 * - O index.html aplica o `<html data-tema>` antes de pintar (sem "piscar" claro); aqui só se troca depois.
 * - As cores do escuro ficam em estilos/tokens.css. Impressão continua sempre clara.
 */
import { useSyncExternalStore } from 'react';

export type Tema = 'claro' | 'escuro';
export const CHAVE_TEMA = 'ckfrutas.tema';
const EVENTO = 'ckfrutas:tema';
/** Cor da barra do navegador no celular (meta theme-color). */
const COR_BARRA: Record<Tema, string> = { claro: '#161616', escuro: '#0b0b0a' };

export function escolherTema(salvo: string | null, sistemaEscuro: boolean): Tema {
  if (salvo === 'claro' || salvo === 'escuro') return salvo;
  return sistemaEscuro ? 'escuro' : 'claro';
}

export function outroTema(t: Tema): Tema {
  return t === 'claro' ? 'escuro' : 'claro';
}

export function temaAtual(): Tema {
  return document.documentElement.dataset.tema === 'escuro' ? 'escuro' : 'claro';
}

function aplicar(t: Tema) {
  document.documentElement.dataset.tema = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', COR_BARRA[t]);
  window.dispatchEvent(new Event(EVENTO));
}

export function definirTema(t: Tema) {
  try {
    localStorage.setItem(CHAVE_TEMA, t);
  } catch {
    /* modo anônimo sem armazenamento: vale só nesta página */
  }
  aplicar(t);
}

/** Chamar uma vez ao iniciar: acompanha a escolha feita em outra aba (ex.: no site). */
export function acompanharTema() {
  window.addEventListener('storage', (e) => {
    if (e.key === CHAVE_TEMA || e.key === null) {
      aplicar(escolherTema(e.key === null ? null : e.newValue, matchMedia('(prefers-color-scheme: dark)').matches));
    }
  });
  aplicar(temaAtual());
}

function assinar(aviso: () => void) {
  window.addEventListener(EVENTO, aviso);
  return () => window.removeEventListener(EVENTO, aviso);
}

export function useTema(): [Tema, () => void] {
  const tema = useSyncExternalStore(assinar, temaAtual, () => 'claro' as Tema);
  return [tema, () => definirTema(outroTema(tema))];
}
