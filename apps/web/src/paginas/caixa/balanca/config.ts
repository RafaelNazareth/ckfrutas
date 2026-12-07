/**
 * Configuração da balança, guardada NESTE computador (localStorage): cada caixa tem a sua porta e o seu modelo.
 * Os valores padrão são os mais comuns nas Toledo Prix (2400 bps, 8 bits, sem paridade, 1 bit de parada);
 * confirmar no manual quando o modelo da cliente chegar (Q-004b / Q-042).
 */
import { PROTOCOLOS, type ProtocoloBalanca } from './protocolos.ts';

/** NENHUMA = peso digitado (como antes). SERIAL = Web Serial (cabo serial ou USB). SIMULADA = demonstração/testes. */
export type ModoBalanca = 'NENHUMA' | 'SERIAL' | 'SIMULADA';
export type Paridade = 'none' | 'even' | 'odd';

/** As do parâmetro C10 da Toledo 8217 (o manual também lista 300, que nenhum PDV usa). */
export const VELOCIDADES = [1200, 2400, 4800, 9600, 19200] as const;

export interface ConfigBalanca {
  modo: ModoBalanca;
  protocolo: ProtocoloBalanca;
  baudRate: (typeof VELOCIDADES)[number];
  dataBits: 7 | 8;
  parity: Paridade;
  stopBits: 1 | 2;
  /** De quanto em quanto tempo pede o peso (ms). */
  intervaloMs: number;
  /** Quantas leituras iguais seguidas contam como peso estável. */
  leiturasEstaveis: number;
  /** Casas decimais quando a balança manda o peso sem vírgula (01235). */
  casasDecimais: 2 | 3;
  /** Manda ENQ (0x05) para pedir o peso. Desligue se a balança envia sozinha (contínuo). */
  enviarPedido: boolean;
  /** Porta USB lembrada (para reconectar sozinho a mesma porta ao abrir o caixa). */
  porta: { usbVendorId?: number; usbProductId?: number } | null;
}

export const CONFIG_PADRAO: ConfigBalanca = {
  modo: 'NENHUMA',
  protocolo: 'TOLEDO',
  baudRate: 2400,
  dataBits: 8,
  parity: 'none',
  stopBits: 1,
  intervaloMs: 200,
  leiturasEstaveis: 3,
  casasDecimais: 3,
  enviarPedido: true,
  porta: null,
};

export const CHAVE_CONFIG = 'frutas.caixa.balanca.v1';

/**
 * Balança da cliente: Toledo 8217 de checkout (fotos de 19/11/2026, doc 26). Manual §4.6.3: protocolo P05A
 * (ENQ → STX + 5 dígitos + ETX), 8 bits, sem paridade, 1 bit de parada; peso sem ponto = 3 casas (30 kg, e=5 g).
 * A velocidade depende do parâmetro C10 de cada balança: fica a que já estava (ou use "Procurar velocidade").
 * P05B e P07 também são lidos pelo mesmo protocolo "Toledo" (sinal e ponto/vírgula são reconhecidos).
 */
export function comPadraoToledo8217(c: ConfigBalanca): ConfigBalanca {
  return { ...c, modo: 'SERIAL', protocolo: 'TOLEDO', dataBits: 8, parity: 'none', stopBits: 1, casasDecimais: 3, enviarPedido: true };
}

const entre = (n: unknown, min: number, max: number, padrao: number) =>
  typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? n : padrao;
function umDe<T>(v: unknown, opcoes: readonly T[], padrao: T): T {
  return opcoes.includes(v as T) ? (v as T) : padrao;
}

/** Aceita qualquer coisa (JSON velho, editado à mão) e devolve uma configuração válida. */
export function normalizarConfig(bruto: unknown): ConfigBalanca {
  const o = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>;
  const p = o.porta && typeof o.porta === 'object' ? (o.porta as Record<string, unknown>) : null;
  const protocolo = umDe(o.protocolo, PROTOCOLOS.map((x) => x.id), CONFIG_PADRAO.protocolo);
  return {
    modo: umDe(o.modo, ['NENHUMA', 'SERIAL', 'SIMULADA'] as const, CONFIG_PADRAO.modo),
    protocolo,
    baudRate: umDe(o.baudRate, VELOCIDADES, CONFIG_PADRAO.baudRate),
    dataBits: umDe(o.dataBits, [7, 8] as const, CONFIG_PADRAO.dataBits),
    parity: umDe(o.parity, ['none', 'even', 'odd'] as const, CONFIG_PADRAO.parity),
    stopBits: umDe(o.stopBits, [1, 2] as const, CONFIG_PADRAO.stopBits),
    intervaloMs: entre(o.intervaloMs, 100, 2000, CONFIG_PADRAO.intervaloMs),
    leiturasEstaveis: entre(o.leiturasEstaveis, 1, 10, CONFIG_PADRAO.leiturasEstaveis),
    casasDecimais: umDe(o.casasDecimais, [2, 3] as const, CONFIG_PADRAO.casasDecimais),
    enviarPedido: typeof o.enviarPedido === 'boolean' ? o.enviarPedido : protocolo !== 'TOLEDO_P03',
    porta: p
      ? {
          ...(typeof p.usbVendorId === 'number' ? { usbVendorId: p.usbVendorId } : {}),
          ...(typeof p.usbProductId === 'number' ? { usbProductId: p.usbProductId } : {}),
        }
      : null,
  };
}

type Guardador = Pick<Storage, 'getItem' | 'setItem'>;

export function lerConfig(armazenamento: Guardador | null): ConfigBalanca {
  try {
    const t = armazenamento?.getItem(CHAVE_CONFIG);
    return normalizarConfig(t ? JSON.parse(t) : null);
  } catch {
    return { ...CONFIG_PADRAO };
  }
}

export function gravarConfig(armazenamento: Guardador | null, c: ConfigBalanca): void {
  try {
    armazenamento?.setItem(CHAVE_CONFIG, JSON.stringify(c));
  } catch {
    /* navegador sem armazenamento: vale só até recarregar */
  }
}

/** Tempo sem resposta (ms) para dizer "a balança não responde": 5 pedidos perdidos, no mínimo 1,5 s. */
export function tempoSemResposta(c: Pick<ConfigBalanca, 'intervaloMs'>): number {
  return Math.max(1500, c.intervaloMs * 5);
}
