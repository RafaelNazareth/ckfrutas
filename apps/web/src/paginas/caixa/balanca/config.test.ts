import { describe, expect, it } from 'vitest';
import { CHAVE_CONFIG, CONFIG_PADRAO, gravarConfig, lerConfig, normalizarConfig, tempoSemResposta } from './config.ts';

function armazenamentoFalso(inicial: Record<string, string> = {}) {
  const m = new Map(Object.entries(inicial));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

describe('configuração da balança', () => {
  it('sem nada guardado: padrão (sem balança, Toledo 2400 8N1)', () => {
    expect(lerConfig(armazenamentoFalso())).toEqual(CONFIG_PADRAO);
    expect(CONFIG_PADRAO).toMatchObject({ modo: 'NENHUMA', protocolo: 'TOLEDO', baudRate: 2400, dataBits: 8, parity: 'none', stopBits: 1 });
  });
  it('JSON quebrado não derruba o caixa', () => {
    expect(lerConfig(armazenamentoFalso({ [CHAVE_CONFIG]: '{nada' }))).toEqual(CONFIG_PADRAO);
    expect(lerConfig(null)).toEqual(CONFIG_PADRAO);
  });
  it('grava e lê de volta', () => {
    const a = armazenamentoFalso();
    const c = { ...CONFIG_PADRAO, modo: 'SIMULADA' as const, baudRate: 9600 as const, porta: { usbVendorId: 0x067b, usbProductId: 0x2303 } };
    gravarConfig(a, c);
    expect(lerConfig(a)).toEqual(c);
  });
  it('valores fora do permitido voltam ao padrão', () => {
    const c = normalizarConfig({ modo: 'X', baudRate: 115200, dataBits: 6, parity: 'mark', intervaloMs: 5, leiturasEstaveis: 99, casasDecimais: 4 });
    expect(c).toMatchObject({ modo: 'NENHUMA', baudRate: 2400, dataBits: 8, parity: 'none', intervaloMs: 200, leiturasEstaveis: 3, casasDecimais: 3 });
  });
  it('P03 sem dizer nada: não envia pedido (é contínuo)', () => {
    expect(normalizarConfig({ protocolo: 'TOLEDO_P03' }).enviarPedido).toBe(false);
    expect(normalizarConfig({ protocolo: 'TOLEDO_P03', enviarPedido: true }).enviarPedido).toBe(true);
  });
  it('tempo sem resposta: 5 pedidos, no mínimo 1,5 s', () => {
    expect(tempoSemResposta({ intervaloMs: 200 })).toBe(1500);
    expect(tempoSemResposta({ intervaloMs: 500 })).toBe(2500);
  });
});

describe('Toledo 8217 (balança da cliente, doc 26)', () => {
  it('velocidades do parâmetro C10 do manual (1200 a 19200) são aceitas', async () => {
    const { VELOCIDADES } = await import('./config.ts');
    expect([...VELOCIDADES]).toEqual([1200, 2400, 4800, 9600, 19200]);
    expect(normalizarConfig({ baudRate: 19200 }).baudRate).toBe(19200);
  });
  it('padrão 8217: protocolo Toledo (P05A), 8N1, 3 casas, pede com ENQ; não mexe na porta escolhida', async () => {
    const { comPadraoToledo8217 } = await import('./config.ts');
    const porta = { usbVendorId: 0x067b, usbProductId: 0x2303 };
    const c = comPadraoToledo8217({ ...CONFIG_PADRAO, protocolo: 'FILIZOLA', dataBits: 7, parity: 'even', porta, baudRate: 9600 });
    expect(c).toMatchObject({ modo: 'SERIAL', protocolo: 'TOLEDO', dataBits: 8, parity: 'none', stopBits: 1, casasDecimais: 3, enviarPedido: true, porta, baudRate: 9600 });
  });
});
