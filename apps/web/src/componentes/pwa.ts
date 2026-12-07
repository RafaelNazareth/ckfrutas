/**
 * Registro do service worker (PWA) e estado "há nova versão esperando".
 * - O SW (gerado pelo vite-plugin-pwa/Workbox) só existe no build; em `npm run dev` nada é registrado.
 * - `registerType: 'prompt'`: a nova versão fica ESPERANDO; só ativa quando `atualizarAgora()` é chamado
 *   (o AvisoAtualizacao só chama com a fila do caixa vazia — doc 11).
 */
import { registerSW } from 'virtual:pwa-register';
import { ArmazenamentoDexie, temIndexedDb } from '../paginas/caixa/armazenamentoDexie.ts';

/** De quanto em quanto tempo perguntar ao servidor se há versão nova (com a página aberta o dia todo). */
const INTERVALO_VERIFICACAO_MS = 30 * 60 * 1000;

type Ouvinte = () => void;
const ouvintes = new Set<Ouvinte>();
let novaVersao = false;
let atualizar: ((recarregar?: boolean) => Promise<void>) | null = null;

function avisar() {
  for (const o of ouvintes) o();
}

/** Registra o SW uma única vez (chamado no main.tsx). */
export function iniciarPwa(): void {
  if (atualizar || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  atualizar = registerSW({
    onNeedRefresh() {
      novaVersao = true;
      avisar();
    },
    onRegisteredSW(_url, registro) {
      if (!registro) return;
      setInterval(() => {
        if (navigator.onLine && !registro.installing) registro.update().catch(() => undefined);
      }, INTERVALO_VERIFICACAO_MS);
    },
    onRegisterError(erro) {
      console.warn('Service worker não registrado (o app não abrirá sem internet):', erro);
    },
  });
}

export function inscreverNovaVersao(ouvinte: Ouvinte): () => void {
  ouvintes.add(ouvinte);
  return () => ouvintes.delete(ouvinte);
}

export function haNovaVersao(): boolean {
  return novaVersao;
}

/** Ativa a versão que está esperando e recarrega a página. Quem chama já conferiu a fila. */
export async function atualizarAgora(): Promise<void> {
  if (atualizar) await atualizar(true);
}

/** Vendas PENDENTES na fila do caixa (IndexedDB). `null` se não deu para conferir. Só leitura. */
export async function contarVendasPendentes(): Promise<number | null> {
  try {
    if (!temIndexedDb()) return null;
    return (await new ArmazenamentoDexie().listarVendas('PENDENTE')).length;
  } catch {
    return null;
  }
}
