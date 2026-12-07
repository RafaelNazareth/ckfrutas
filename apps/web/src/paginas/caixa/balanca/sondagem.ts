/**
 * "Procurar velocidade": abre a porta em cada velocidade, manda o pedido de peso (ENQ) e vê se volta um quadro que
 * o protocolo entende. Serve para a Toledo 8217 da cliente, cuja velocidade (parâmetro C10: 1200 a 19200) depende
 * de como o técnico a deixou. Velocidade errada na serial = bytes trocados, que nunca formam um quadro válido.
 *
 * Não sabe de Web Serial: recebe `abrir(baud)` (porta de verdade, ou falsa nos testes). Sempre fecha o que abriu.
 */
import type { Transporte } from './motor.ts';
import { decodificarQuadro, extrairQuadros, pedidoDoProtocolo, type ProtocoloBalanca } from './protocolos.ts';

/** Mais comuns primeiro (fóruns e suporte de PDV: 8217 em 2400 ou 9600). */
export const ORDEM_SONDAGEM = [2400, 9600, 4800, 19200, 1200] as const;

export interface OpcoesSondagem {
  abrir: (baudRate: number) => Promise<Transporte>;
  protocolo: ProtocoloBalanca;
  casasDecimais: number;
  /** Tempo de resposta por tentativa. Padrão 450 ms (o ACBr espera ~200 ms pela Toledo). */
  esperaMs?: number;
  esperar?: (ms: number) => Promise<void>;
  aoTentar?: (baudRate: number) => void;
}

export type ResultadoSondagem = { achou: true; baudRate: number; amostra: string } | { achou: false; tentadas: number[] };

const dormir = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

export async function procurarVelocidade(o: OpcoesSondagem): Promise<ResultadoSondagem> {
  const esperar = o.esperar ?? dormir;
  const espera = o.esperaMs ?? 450;
  const pedido = pedidoDoProtocolo(o.protocolo);
  const tentadas: number[] = [];
  for (const baud of ORDEM_SONDAGEM) {
    tentadas.push(baud);
    o.aoTentar?.(baud);
    let porta: Transporte;
    try {
      porta = await o.abrir(baud);
    } catch {
      continue;
    }
    let recebido = new Uint8Array(0);
    const lendo = porta
      .ler((bytes) => {
        const junto = new Uint8Array(recebido.length + bytes.length);
        junto.set(recebido);
        junto.set(bytes, recebido.length);
        recebido = junto;
      })
      .catch(() => {});
    try {
      // Duas tentativas: a 1ª resposta às vezes vem cortada logo depois de abrir a porta.
      for (let i = 0; i < 2; i++) {
        if (pedido) await porta.escrever(pedido).catch(() => {});
        await esperar(espera / 2);
      }
    } finally {
      await porta.fechar().catch(() => {});
      await lendo;
    }
    const { quadros } = extrairQuadros(recebido, o.protocolo);
    for (const q of quadros) {
      const l = decodificarQuadro(o.protocolo, q, { casasDecimais: o.casasDecimais });
      if (l.tipo !== 'ERRO') return { achou: true, baudRate: baud, amostra: String.fromCharCode(...q).replace(/[\x00-\x1f]/g, '') };
    }
  }
  return { achou: false, tentadas };
}
