import { describe, expect, it } from 'vitest';
import { ENQ, ETX, STX } from './protocolos.ts';
import type { Transporte } from './motor.ts';
import { ORDEM_SONDAGEM, procurarVelocidade } from './sondagem.ts';

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const b = (...partes: (number | string)[]) => new Uint8Array(partes.flatMap((p) => (typeof p === 'string' ? ascii(p) : [p])));

/** Balança de mentira: só responde ao ENQ na velocidade certa; nas outras manda lixo (como a serial real). */
function balancaFalsa(velocidadeCerta: number, resposta: Uint8Array) {
  const abertas: number[] = [];
  let fechadas = 0;
  const abrir = async (baud: number): Promise<Transporte> => {
    abertas.push(baud);
    let aoReceber: ((x: Uint8Array) => void) | null = null;
    let soltar: () => void = () => {};
    return {
      descricao: 'falsa',
      escrever: async (bytes) => {
        if (bytes[0] !== ENQ) return;
        aoReceber?.(baud === velocidadeCerta ? resposta : b(0xff, 0x80, 0xfe));
      },
      ler: (fn) =>
        new Promise<void>((ok) => {
          aoReceber = fn;
          soltar = ok;
        }),
      fechar: async () => {
        fechadas++;
        soltar();
      },
    };
  };
  return { abrir, abertas, fechadas: () => fechadas };
}

const semEspera = () => Promise.resolve();

describe('procurar velocidade da balança', () => {
  it('acha a velocidade em que a 8217 responde (P05A) e fecha todas as portas que abriu', async () => {
    const f = balancaFalsa(9600, b(STX, '00000', ETX));
    const r = await procurarVelocidade({ abrir: f.abrir, protocolo: 'TOLEDO', casasDecimais: 3, esperar: semEspera });
    expect(r).toMatchObject({ achou: true, baudRate: 9600 });
    expect(f.abertas.at(-1)).toBe(9600);
    expect(f.fechadas()).toBe(f.abertas.length);
  });
  it('resposta de estado (instável) também prova que a velocidade está certa', async () => {
    const f = balancaFalsa(4800, b(STX, 'IIIII', ETX));
    expect(await procurarVelocidade({ abrir: f.abrir, protocolo: 'TOLEDO', casasDecimais: 3, esperar: semEspera })).toMatchObject({ achou: true, baudRate: 4800 });
  });
  it('começa pelas mais comuns da Toledo (2400 e 9600)', () => {
    expect(ORDEM_SONDAGEM.slice(0, 2)).toEqual([2400, 9600]);
  });
  it('nenhuma velocidade responde: diz quais tentou', async () => {
    const f = balancaFalsa(-1, b());
    const r = await procurarVelocidade({ abrir: f.abrir, protocolo: 'TOLEDO', casasDecimais: 3, esperar: semEspera });
    expect(r).toEqual({ achou: false, tentadas: [...ORDEM_SONDAGEM] });
  });
  it('porta que não abre não para a procura', async () => {
    const f = balancaFalsa(9600, b(STX, '01235', ETX));
    const abrir = async (baud: number) => {
      if (baud === 2400) throw new Error('falhou');
      return f.abrir(baud);
    };
    expect(await procurarVelocidade({ abrir, protocolo: 'TOLEDO', casasDecimais: 3, esperar: semEspera })).toMatchObject({ achou: true, baudRate: 9600 });
  });
});
