import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErroAbrirBalanca, MotorBalanca, type ConfigMotor, type EstadoBalanca, type Transporte } from './motor.ts';
import { BalancaSimulada, pesoNoInstante, quadroToledo } from './simulador.ts';
import { ETX, STX } from './protocolos.ts';

const CONFIG: ConfigMotor = { protocolo: 'TOLEDO', intervaloMs: 200, leiturasEstaveis: 3, casasDecimais: 3, enviarPedido: true };
const quadro = (s: string) => new Uint8Array([STX, ...Array.from(s, (c) => c.charCodeAt(0)), ETX]);

/** Porta de mentira controlada pelo teste. */
function portaFalsa() {
  const escritos: Uint8Array[] = [];
  let receber: ((b: Uint8Array) => void) | null = null;
  let cair: ((e: Error) => void) | null = null;
  let fechada = false;
  const t: Transporte = {
    descricao: 'Porta de teste',
    escrever: async (b) => void escritos.push(b),
    ler: (fn) =>
      new Promise((ok, falha) => {
        receber = fn;
        cair = falha;
      }),
    fechar: async () => {
      fechada = true;
    },
  };
  return {
    t,
    escritos,
    mandar: (b: Uint8Array) => receber?.(b),
    cair: (m: string) => cair?.(new Error(m)),
    get fechada() {
      return fechada;
    },
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('MotorBalanca', () => {
  it('conecta, pede com ENQ a cada intervalo e estabiliza com 3 leituras iguais', async () => {
    const p = portaFalsa();
    const m = new MotorBalanca({ abrir: async () => p.t, config: CONFIG });
    expect(await m.conectar()).toBe(true);
    expect(m.obter().conexao).toBe('CONECTADA');
    expect(m.obter().descricao).toBe('Porta de teste');
    expect(p.escritos).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(400);
    expect(p.escritos.length).toBe(3);
    expect([...p.escritos[0]!]).toEqual([0x05]);

    p.mandar(quadro('01200'));
    expect(m.obter().situacao).toEqual({ tipo: 'ESTABILIZANDO', milesimos: 1200 });
    p.mandar(quadro('01235'));
    p.mandar(new Uint8Array([STX, 0x30, 0x31])); // quadro chegando em pedaços
    p.mandar(new Uint8Array([0x32, 0x33, 0x35, ETX]));
    expect(m.obter().situacao).toEqual({ tipo: 'ESTABILIZANDO', milesimos: 1235 });
    p.mandar(quadro('01235'));
    expect(m.obter().situacao).toEqual({ tipo: 'ESTAVEL', milesimos: 1235 });
    expect(m.obter().ultimoQuadro).toMatchObject({ hex: '02 30 31 32 33 35 03', texto: '<STX>01235<ETX>' });
    expect(m.obter().registro.some((r) => r.direcao === 'TX' && r.hex === '05')).toBe(true);
    await m.desligar();
  });

  it('sem resposta por 1,5 s: SEM_RESPOSTA (o caixa volta ao peso digitado); responde de novo: CONECTADA', async () => {
    const p = portaFalsa();
    const m = new MotorBalanca({ abrir: async () => p.t, config: CONFIG });
    await m.conectar();
    await vi.advanceTimersByTimeAsync(1800);
    expect(m.obter().conexao).toBe('SEM_RESPOSTA');
    expect(m.obter().mensagem).toMatch(/não responde/);
    p.mandar(quadro('00500'));
    expect(m.obter().conexao).toBe('CONECTADA');
    await m.desligar();
  });

  it('porta cai: PERDIDA e religa sozinho depois de alguns segundos', async () => {
    const p1 = portaFalsa();
    const p2 = portaFalsa();
    const abrir = vi.fn().mockResolvedValueOnce(p1.t).mockResolvedValueOnce(p2.t);
    const m = new MotorBalanca({ abrir, config: CONFIG, tentarDeNovoMs: 3000 });
    const vistos: EstadoBalanca['conexao'][] = [];
    m.ouvir((e) => vistos.push(e.conexao));
    await m.conectar();
    p1.mandar(quadro('00500'));
    p1.cair('The device has been lost.');
    await vi.advanceTimersByTimeAsync(0);
    expect(m.obter().conexao).toBe('PERDIDA');
    expect(m.obter().situacao).toBeNull();
    expect(m.obter().mensagem).toMatch(/desconectada/);
    expect(p1.fechada).toBe(true);
    const escritosAntes = p1.escritos.length;
    await vi.advanceTimersByTimeAsync(3000);
    expect(abrir).toHaveBeenCalledTimes(2);
    expect(m.obter().conexao).toBe('CONECTADA');
    expect(p1.escritos.length).toBe(escritosAntes); // porta velha não recebe mais pedidos
    expect(vistos).toContain('PERDIDA');
    await m.desligar();
  });

  it('falha ao abrir: tenta de novo; sem porta autorizada (tentarDeNovo=false): fica desligada', async () => {
    const abrir = vi.fn().mockRejectedValue(new Error('Failed to open serial port.'));
    const m = new MotorBalanca({ abrir, config: CONFIG, tentarDeNovoMs: 1000 });
    expect(await m.conectar()).toBe(false);
    expect(m.obter().conexao).toBe('PERDIDA');
    await vi.advanceTimersByTimeAsync(1000);
    expect(abrir).toHaveBeenCalledTimes(2);
    await m.desligar();

    const m2 = new MotorBalanca({ abrir: () => Promise.reject(new ErroAbrirBalanca('Nenhuma porta autorizada', false)), config: CONFIG });
    await m2.conectar();
    expect(m2.obter()).toMatchObject({ conexao: 'DESLIGADA', mensagem: 'Nenhuma porta autorizada' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(m2.obter().conexao).toBe('DESLIGADA');
  });

  it('desligar para os pedidos e fecha a porta', async () => {
    const p = portaFalsa();
    const m = new MotorBalanca({ abrir: async () => p.t, config: CONFIG });
    await m.conectar();
    await m.desligar();
    const n = p.escritos.length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(p.escritos.length).toBe(n);
    expect(p.fechada).toBe(true);
    expect(m.obter().conexao).toBe('DESLIGADA');
  });

  it('modo contínuo (sem pedido): não escreve nada, só lê', async () => {
    const p = portaFalsa();
    const m = new MotorBalanca({ abrir: async () => p.t, config: { ...CONFIG, protocolo: 'TOLEDO_P03', enviarPedido: false } });
    await m.conectar();
    await vi.advanceTimersByTimeAsync(1000);
    expect(p.escritos).toHaveLength(0);
    await m.desligar();
  });
});

describe('balança simulada', () => {
  it('prato vazio = 00000; recém-colocado = IIIII; oscila perto do alvo; depois fica no alvo', () => {
    let agora = 1000;
    const s = new BalancaSimulada({ agora: () => agora, aleatorio: () => 0.9 });
    expect(new TextDecoder().decode(s.resposta())).toBe('\x0200000\x03');
    s.colocar(1235);
    expect(new TextDecoder().decode(s.resposta())).toBe('\x02IIIII\x03');
    agora += 300;
    const oscilando = pesoNoInstante(s.prato, agora, () => 0.9)!;
    expect(oscilando).not.toBe(1235);
    expect(Math.abs(oscilando - 1235)).toBeLessThan(100);
    expect(oscilando % 5).toBe(0);
    agora += 1000;
    expect(new TextDecoder().decode(s.resposta())).toBe('\x0201235\x03');
    s.retirar();
    expect(new TextDecoder().decode(s.resposta())).toBe('\x0200000\x03');
  });

  it('peso aleatório entre 300 g e 2,5 kg, múltiplo de 5 g; estabiliza entre 0,5 e 1 s', () => {
    for (const r of [0, 0.37, 0.999]) {
      const s = new BalancaSimulada({ agora: () => 0, aleatorio: () => r });
      const p = s.colocar();
      expect(p).toBeGreaterThanOrEqual(300);
      expect(p).toBeLessThanOrEqual(2500);
      expect(p % 5).toBe(0);
      expect(s.prato!.assentaEm).toBeGreaterThanOrEqual(500);
      expect(s.prato!.assentaEm).toBeLessThanOrEqual(1000);
    }
  });

  it('acima de 15 kg responde SSSSS', () => {
    expect(new TextDecoder().decode(quadroToledo(16_000))).toBe('\x02SSSSS\x03');
  });

  it('fluxo inteiro com o motor: coloca o produto e chega a ESTAVEL no peso certo em ~1 s', async () => {
    const s = new BalancaSimulada({ aleatorio: () => 0.5 });
    const m = new MotorBalanca({ abrir: () => s.abrir(), config: CONFIG });
    await m.conectar();
    await vi.advanceTimersByTimeAsync(500);
    expect(m.obter().situacao).toEqual({ tipo: 'SEM_PESO' });
    s.colocar(1480);
    await vi.advanceTimersByTimeAsync(300);
    expect(m.obter().situacao?.tipo).not.toBe('ESTAVEL');
    await vi.advanceTimersByTimeAsync(1500);
    expect(m.obter().situacao).toEqual({ tipo: 'ESTAVEL', milesimos: 1480 });
    await m.desligar();
  });

  it('cabo solto derruba a conexão; religado, o motor volta sozinho', async () => {
    const s = new BalancaSimulada();
    const m = new MotorBalanca({ abrir: () => s.abrir(), config: CONFIG, tentarDeNovoMs: 1000 });
    await m.conectar();
    s.soltarCabo();
    await vi.advanceTimersByTimeAsync(0);
    expect(m.obter().conexao).toBe('PERDIDA');
    await vi.advanceTimersByTimeAsync(2500);
    expect(m.obter().conexao).toBe('PERDIDA'); // ainda sem cabo
    s.religarCabo();
    await vi.advanceTimersByTimeAsync(1000);
    expect(m.obter().conexao).toBe('CONECTADA');
    await m.desligar();
  });
});
