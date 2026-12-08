/**
 * A impressora deste computador (Elgin i9, doc 26): configuração + envio. O caixa usa por aqui.
 *
 * No modo NAVEGADOR estas funções devolvem 'NAVEGADOR' e quem chamou usa `window.print()` (a folha é HTML,
 * ver ImpressaoComprovante.tsx). No modo DIRETA mandam ESC/POS pela porta serial.
 */
import { useSyncExternalStore } from 'react';
import type { FormaPagamento } from '@frutas/dominio';
import type { Comprovante } from '../comprovante.ts';
import type { SessaoCaixa } from '../movimentosCaixa.ts';
import { temWebSerial } from '../balanca/webSerial.ts';
import {
  deveAbrirGaveta,
  gravarConfigImpressora,
  lerConfigImpressora,
  viasDaVenda,
  type ConfigImpressora,
} from './config.ts';
import { GAVETA, bobinaDeTeste, bobinaDoComprovante, bobinaDoDanfe, bobinaDoFechamento } from './escpos.ts';
import type { Danfe } from '../../fiscal/danfe.ts';
import { enviarBytes } from './porta.ts';

function armazenamento(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

let config: ConfigImpressora = lerConfigImpressora(armazenamento());
const ouvintes = new Set<() => void>();

export const configImpressora = (): ConfigImpressora => config;
function ouvir(fn: () => void) {
  ouvintes.add(fn);
  return () => ouvintes.delete(fn);
}
export function useConfigImpressora(): ConfigImpressora {
  return useSyncExternalStore(ouvir, configImpressora);
}

export function salvarConfigImpressora(nova: ConfigImpressora): void {
  config = nova;
  gravarConfigImpressora(armazenamento(), nova);
  for (const fn of ouvintes) fn();
}

/** DIRETA sem Web Serial (outro navegador) cai para a impressão do Windows: nunca fica sem imprimir. */
export function modoImpressoraEfetivo(c: ConfigImpressora = config): ConfigImpressora['modo'] {
  return c.modo === 'DIRETA' && !temWebSerial() ? 'NAVEGADOR' : c.modo;
}

function juntar(partes: readonly (Uint8Array | readonly number[])[]): Uint8Array {
  const total = partes.reduce((n, p) => n + p.length, 0);
  const saida = new Uint8Array(total);
  let i = 0;
  for (const p of partes) {
    saida.set(p, i);
    i += p.length;
  }
  return saida;
}

export type ResultadoImpressao = 'NAVEGADOR' | 'IMPRESSO';

/** Comprovante da venda (todas as vias), com o pulso da gaveta na frente quando `abrirGaveta`. */
export async function imprimirComprovanteDireto(c: Comprovante, opcoes: { abrirGaveta?: boolean } = {}): Promise<ResultadoImpressao> {
  if (modoImpressoraEfetivo() !== 'DIRETA') return 'NAVEGADOR';
  const vias = viasDaVenda(config, c.fiado).map((via) => bobinaDoComprovante(c, config, via).bytes());
  await enviarBytes(config, juntar([...(opcoes.abrirGaveta ? [GAVETA] : []), ...vias]));
  return 'IMPRESSO';
}

/** Ao concluir a venda sem imprimir: só abre a gaveta, se a configuração pedir (dinheiro na venda, por ex.). */
export async function abrirGavetaSePrecisar(formas: readonly FormaPagamento[]): Promise<boolean> {
  if (modoImpressoraEfetivo() !== 'DIRETA' || !deveAbrirGaveta(config, formas)) return false;
  await enviarBytes(config, new Uint8Array(GAVETA));
  return true;
}

export async function imprimirFechamentoDireto(s: SessaoCaixa): Promise<ResultadoImpressao> {
  if (modoImpressoraEfetivo() !== 'DIRETA') return 'NAVEGADOR';
  await enviarBytes(config, bobinaDoFechamento(s, config).bytes());
  return 'IMPRESSO';
}

/** DANFE NFC-e (doc 31): uma via, com o QR Code nativo da impressora. */
export async function imprimirDanfeDireto(d: Danfe): Promise<ResultadoImpressao> {
  if (modoImpressoraEfetivo() !== 'DIRETA') return 'NAVEGADOR';
  await enviarBytes(config, bobinaDoDanfe(d, config).bytes());
  return 'IMPRESSO';
}

/** Botões da janela Impressora (usam a configuração em edição, ainda não salva). */
export function imprimirTeste(c: ConfigImpressora): Promise<void> {
  return enviarBytes(c, bobinaDeTeste(c).bytes());
}
export function testarGaveta(c: ConfigImpressora): Promise<void> {
  return enviarBytes(c, new Uint8Array(GAVETA));
}

export { deveAbrirGaveta };
