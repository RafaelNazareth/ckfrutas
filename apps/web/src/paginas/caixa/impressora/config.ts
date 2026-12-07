/**
 * Configuração da impressora do balcão (Elgin i9, doc 26), guardada NESTE computador (localStorage), como a balança.
 *
 * Dois jeitos de imprimir:
 *  - NAVEGADOR (padrão): a i9 instalada no Windows com o driver da Elgin; o caixa chama a impressão do navegador.
 *    Funciona em qualquer cabo (USB, serial, rede). Para não aparecer a janela de impressão, abrir o Chrome/Edge
 *    do caixa com `--kiosk-printing` e deixar a i9 como impressora padrão (doc 26, roteiro).
 *  - DIRETA: o caixa manda ESC/POS pela porta serial (Web Serial). Serve para a i9 no cabo serial ou no USB em modo
 *    porta COM virtual. Mais rápido, corta o papel sempre e **abre a gaveta** (o navegador não consegue).
 */
import type { FormaPagamento } from '@frutas/dominio';
import type { Acentos } from './escpos.ts';

export type ModoImpressora = 'NAVEGADOR' | 'DIRETA';
export type QuandoGaveta = 'NUNCA' | 'DINHEIRO' | 'SEMPRE';
export type ImpressaoAutomatica = 'NAO' | 'SEMPRE' | 'FIADO';

export const COLUNAS = [48, 42, 32] as const;
/** i9 serial: velocidade configurável na própria impressora (a autoimpressão mostra a atual). */
export const VELOCIDADES_IMPRESSORA = [9600, 19200, 38400, 57600, 115200] as const;

export interface ConfigImpressora {
  modo: ModoImpressora;
  colunas: (typeof COLUNAS)[number];
  acentos: Acentos;
  cortar: boolean;
  gaveta: QuandoGaveta;
  automatica: ImpressaoAutomatica;
  /** Vias do comprovante no fiado (2 = uma assinada fica na loja). */
  viasFiado: 1 | 2;
  baudRate: (typeof VELOCIDADES_IMPRESSORA)[number];
  porta: { usbVendorId?: number; usbProductId?: number } | null;
}

export const CONFIG_IMPRESSORA_PADRAO: ConfigImpressora = {
  modo: 'NAVEGADOR',
  colunas: 48,
  acentos: 'PC850',
  cortar: true,
  gaveta: 'NUNCA',
  automatica: 'NAO',
  viasFiado: 1,
  baudRate: 9600,
  porta: null,
};

export const CHAVE_CONFIG_IMPRESSORA = 'frutas.caixa.impressora.v1';

function umDe<T>(v: unknown, opcoes: readonly T[], padrao: T): T {
  return opcoes.includes(v as T) ? (v as T) : padrao;
}

export function normalizarConfigImpressora(bruto: unknown): ConfigImpressora {
  const o = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>;
  const p = o.porta && typeof o.porta === 'object' ? (o.porta as Record<string, unknown>) : null;
  const d = CONFIG_IMPRESSORA_PADRAO;
  return {
    modo: umDe(o.modo, ['NAVEGADOR', 'DIRETA'] as const, d.modo),
    colunas: umDe(o.colunas, COLUNAS, d.colunas),
    acentos: umDe(o.acentos, ['PC850', 'SEM_ACENTO'] as const, d.acentos),
    cortar: typeof o.cortar === 'boolean' ? o.cortar : d.cortar,
    gaveta: umDe(o.gaveta, ['NUNCA', 'DINHEIRO', 'SEMPRE'] as const, d.gaveta),
    automatica: umDe(o.automatica, ['NAO', 'SEMPRE', 'FIADO'] as const, d.automatica),
    viasFiado: umDe(o.viasFiado, [1, 2] as const, d.viasFiado),
    baudRate: umDe(o.baudRate, VELOCIDADES_IMPRESSORA, d.baudRate),
    porta: p
      ? {
          ...(typeof p.usbVendorId === 'number' ? { usbVendorId: p.usbVendorId } : {}),
          ...(typeof p.usbProductId === 'number' ? { usbProductId: p.usbProductId } : {}),
        }
      : null,
  };
}

type Guardador = Pick<Storage, 'getItem' | 'setItem'>;

export function lerConfigImpressora(a: Guardador | null): ConfigImpressora {
  try {
    const t = a?.getItem(CHAVE_CONFIG_IMPRESSORA);
    return normalizarConfigImpressora(t ? JSON.parse(t) : null);
  } catch {
    return { ...CONFIG_IMPRESSORA_PADRAO };
  }
}

export function gravarConfigImpressora(a: Guardador | null, c: ConfigImpressora): void {
  try {
    a?.setItem(CHAVE_CONFIG_IMPRESSORA, JSON.stringify(c));
  } catch {
    /* sem armazenamento: vale até recarregar */
  }
}

/** Imprimir o comprovante sozinho, logo que a venda é concluída. */
export function deveImprimirSozinho(c: ConfigImpressora, fiado: boolean): boolean {
  return c.automatica === 'SEMPRE' || (c.automatica === 'FIADO' && fiado);
}

/** Abrir a gaveta ao concluir a venda (só na impressão direta: o pulso sai pela impressora). */
export function deveAbrirGaveta(c: ConfigImpressora, formas: readonly FormaPagamento[]): boolean {
  if (c.modo !== 'DIRETA') return false;
  return c.gaveta === 'SEMPRE' || (c.gaveta === 'DINHEIRO' && formas.includes('DINHEIRO'));
}

/** Rótulo de cada via (undefined = via única, sem rótulo). */
export function viasDaVenda(c: ConfigImpressora, fiado: boolean): (string | undefined)[] {
  return fiado && c.viasFiado === 2 ? ['Via do cliente', 'Via da loja'] : [undefined];
}
