import { describe, expect, it } from 'vitest';
import {
  ENQ,
  ETX,
  STX,
  avaliarEstabilidade,
  bytesParaHex,
  bytesParaTextoVisivel,
  decodificarQuadro,
  estabilidadeInicial,
  extrairQuadros,
  pedidoDoProtocolo,
  type Leitura,
} from './protocolos.ts';

const CR = 0x0d;
const LF = 0x0a;
const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const b = (...partes: (number | string)[]) => new Uint8Array(partes.flatMap((p) => (typeof p === 'string' ? ascii(p) : [p])));

describe('pedido de peso', () => {
  it('Toledo e Filizola pedem com ENQ (0x05); P03 contínuo não pede', () => {
    expect([...pedidoDoProtocolo('TOLEDO')!]).toEqual([ENQ]);
    expect([...pedidoDoProtocolo('FILIZOLA')!]).toEqual([ENQ]);
    expect([...pedidoDoProtocolo('TEXTO')!]).toEqual([ENQ]);
    expect(pedidoDoProtocolo('TOLEDO_P03')).toBeNull();
  });
});

describe('extrairQuadros', () => {
  it('separa STX…ETX e guarda o pedaço incompleto', () => {
    const r = extrairQuadros(b(STX, '01235', ETX, STX, '012'), 'TOLEDO');
    expect(r.quadros.map((q) => [...q])).toEqual([[...b(STX, '01235', ETX)]]);
    expect([...r.resto]).toEqual([...b(STX, '012')]);
  });
  it('lixo antes do STX é descartado', () => {
    const r = extrairQuadros(b('xx', STX, '00500', ETX), 'FILIZOLA');
    expect(r.quadros).toHaveLength(1);
    expect(r.resto).toHaveLength(0);
  });
  it('Toledo também fecha quadro com CR (protocolo C)', () => {
    const r = extrairQuadros(b(STX, '01235', CR), 'TOLEDO');
    expect(r.quadros).toHaveLength(1);
  });
  it('P03 fecha no CR (o byte de checksum seguinte é descartado)', () => {
    const r = extrairQuadros(b(STX, '1', ' ', ' ', '001235', '000000', CR, 0x5a, STX, '1'), 'TOLEDO_P03');
    expect(r.quadros).toHaveLength(1);
    expect([...r.resto]).toEqual([...b(STX, '1')]);
  });
  it('texto: uma linha por CR/LF, ignora linhas vazias', () => {
    const r = extrairQuadros(b('  1.235 kg', CR, LF, 'ST,GS,+0', LF, '00.5'), 'TEXTO');
    expect(r.quadros.map((q) => String.fromCharCode(...q))).toEqual(['  1.235 kg', 'ST,GS,+0']);
    expect(String.fromCharCode(...r.resto)).toBe('00.5');
  });
  it('não deixa o resto crescer sem limite (lixo sem STX)', () => {
    const r = extrairQuadros(new Uint8Array(5000).fill(0x41), 'TOLEDO');
    expect(r.resto.length).toBeLessThanOrEqual(256);
  });
});

describe('Toledo (Prix: ENQ → STX + peso + ETX)', () => {
  const dec = (...p: (number | string)[]) => decodificarQuadro('TOLEDO', b(...p));
  it('5 dígitos = kg com 3 casas', () => {
    expect(dec(STX, '01235', ETX)).toEqual<Leitura>({ tipo: 'PESO', milesimos: 1235, instavel: false });
  });
  it('6 dígitos', () => {
    expect(dec(STX, '012350', ETX)).toEqual<Leitura>({ tipo: 'PESO', milesimos: 12350, instavel: false });
  });
  it('2 casas decimais configuradas', () => {
    expect(decodificarQuadro('TOLEDO', b(STX, '00123', ETX), { casasDecimais: 2 })).toEqual<Leitura>({ tipo: 'PESO', milesimos: 1230, instavel: false });
  });
  it('com vírgula ou ponto lê como kg', () => {
    expect(dec(STX, '1,235', ETX)).toMatchObject({ tipo: 'PESO', milesimos: 1235 });
    expect(dec(STX, '01.235', CR)).toMatchObject({ tipo: 'PESO', milesimos: 1235 });
  });
  it('zero = prato vazio', () => {
    expect(dec(STX, '00000', ETX)).toEqual<Leitura>({ tipo: 'PESO', milesimos: 0, instavel: false });
  });
  it('IIIII instável, NNNNN negativo, SSSSS sobrecarga', () => {
    expect(dec(STX, 'IIIII', ETX)).toEqual<Leitura>({ tipo: 'INSTAVEL' });
    expect(dec(STX, 'NNNNN', ETX)).toEqual<Leitura>({ tipo: 'NEGATIVO' });
    expect(dec(STX, 'SSSSS', ETX)).toEqual<Leitura>({ tipo: 'SOBRECARGA' });
  });
  it('Prt com preço depois do peso: usa só os primeiros dígitos (peso)', () => {
    expect(dec(STX, '01235', ' ', '000699', ETX)).toMatchObject({ tipo: 'PESO', milesimos: 1235 });
  });
  it('resposta estranha vira erro (não trava)', () => {
    expect(dec(STX, '??', ETX).tipo).toBe('ERRO');
    expect(dec(STX, ETX).tipo).toBe('ERRO');
  });
});

describe('Toledo P03 (contínuo: STX SWA SWB SWC peso(6) tara(6) CR)', () => {
  // SWA 0x35 = '5' (0011 0101): bits 0–2 = 101 → 3 casas. SWB 0x30 = '0' (estável, positivo).
  const quadro = (swa: number, swb: number, peso: string) => b(STX, swa, swb, 0x20, peso, '000000', CR);
  it('peso estável com 3 casas', () => {
    expect(decodificarQuadro('TOLEDO_P03', quadro(0x35, 0x30, '001235'))).toEqual<Leitura>({ tipo: 'PESO', milesimos: 1235, instavel: false });
  });
  it('bits de casas decimais do SWA (100 = 2 casas)', () => {
    expect(decodificarQuadro('TOLEDO_P03', quadro(0x34, 0x30, '000123'))).toMatchObject({ milesimos: 1230 });
  });
  it('SWB bit 3 = em movimento (instável com o valor)', () => {
    expect(decodificarQuadro('TOLEDO_P03', quadro(0x35, 0x38, '001240'))).toEqual<Leitura>({ tipo: 'PESO', milesimos: 1240, instavel: true });
  });
  it('SWB bit 1 = negativo, bit 2 = sobrecarga', () => {
    expect(decodificarQuadro('TOLEDO_P03', quadro(0x35, 0x32, '000010'))).toEqual<Leitura>({ tipo: 'NEGATIVO' });
    expect(decodificarQuadro('TOLEDO_P03', quadro(0x35, 0x34, '999999'))).toEqual<Leitura>({ tipo: 'SOBRECARGA' });
  });
  it('quadro curto = erro', () => {
    expect(decodificarQuadro('TOLEDO_P03', b(STX, '50', CR)).tipo).toBe('ERRO');
  });
});

describe('Filizola (ENQ → STX + peso + ETX)', () => {
  const dec = (...p: (number | string)[]) => decodificarQuadro('FILIZOLA', b(...p));
  it('inteiro = gramas (3 casas)', () => {
    expect(dec(STX, '01235', ETX)).toMatchObject({ tipo: 'PESO', milesimos: 1235 });
  });
  it('com separador = kg', () => {
    expect(dec(STX, '1,235', ETX)).toMatchObject({ tipo: 'PESO', milesimos: 1235 });
  });
  it('mais de 10 caracteres: só os 6 primeiros são o peso', () => {
    expect(dec(STX, '001235000699000863', ETX)).toMatchObject({ tipo: 'PESO', milesimos: 1235 });
  });
  it('I/N/S', () => {
    expect(dec(STX, 'IIIII', ETX)).toEqual<Leitura>({ tipo: 'INSTAVEL' });
    expect(dec(STX, 'NNNNN', ETX)).toEqual<Leitura>({ tipo: 'NEGATIVO' });
    expect(dec(STX, 'SSSSS', ETX)).toEqual<Leitura>({ tipo: 'SOBRECARGA' });
  });
  it('C&F C6MT: termina em CR', () => {
    expect(dec(STX, '00350', CR)).toMatchObject({ tipo: 'PESO', milesimos: 350 });
  });
});

describe('Texto (Urano, Elgin e indicadores genéricos)', () => {
  const dec = (s: string) => decodificarQuadro('TEXTO', b(s));
  it('"  1.235 kg"', () => expect(dec('  1.235 kg')).toEqual<Leitura>({ tipo: 'PESO', milesimos: 1235, instavel: false }));
  it('"1,235kg" com vírgula', () => expect(dec('1,235kg')).toMatchObject({ milesimos: 1235 }));
  it('"ST,GS,+001.235kg" estável', () => expect(dec('ST,GS,+001.235kg')).toEqual<Leitura>({ tipo: 'PESO', milesimos: 1235, instavel: false }));
  it('"US,GS,+001.240kg" instável com valor', () => expect(dec('US,GS,+001.240kg')).toEqual<Leitura>({ tipo: 'PESO', milesimos: 1240, instavel: true }));
  it('"OL,GS,+999.999kg" sobrecarga', () => expect(dec('OL,GS,+999.999kg')).toEqual<Leitura>({ tipo: 'SOBRECARGA' }));
  it('negativo', () => expect(dec('ST,GS,-000.120kg')).toEqual<Leitura>({ tipo: 'NEGATIVO' }));
  it('gramas "350 g"', () => expect(dec('350 g')).toMatchObject({ milesimos: 350 }));
  it('Urano "PESO L: 5,10kg"', () => expect(dec('PESO L: 5,10kg')).toMatchObject({ tipo: 'PESO', milesimos: 5100 }));
  it('inteiro sem unidade = milésimos (3 casas)', () => expect(dec('001235')).toMatchObject({ milesimos: 1235 }));
  it('sem número = erro', () => expect(dec('HELLO').tipo).toBe('ERRO'));
  it('ignora STX/ETX em volta', () => expect(decodificarQuadro('TEXTO', b(STX, '0.500kg', ETX))).toMatchObject({ milesimos: 500 }));
});

describe('estabilidade: mesmo valor N leituras seguidas', () => {
  const peso = (m: number, instavel = false): Leitura => ({ tipo: 'PESO', milesimos: m, instavel });
  function rodar(leituras: Leitura[], n = 3) {
    let est = estabilidadeInicial();
    const saidas = [];
    for (const l of leituras) {
      const r = avaliarEstabilidade(est, l, n);
      est = r.estado;
      saidas.push(r.situacao);
    }
    return saidas;
  }
  it('estabiliza na 3ª leitura igual', () => {
    const s = rodar([peso(1200), peso(1235), peso(1235), peso(1235)]);
    expect(s.map((x) => x.tipo)).toEqual(['ESTABILIZANDO', 'ESTABILIZANDO', 'ESTABILIZANDO', 'ESTAVEL']);
    expect(s[3]).toEqual({ tipo: 'ESTAVEL', milesimos: 1235 });
    expect(s[1]).toEqual({ tipo: 'ESTABILIZANDO', milesimos: 1235 });
  });
  it('N = 1 aceita a primeira', () => {
    expect(rodar([peso(500)], 1)[0]).toEqual({ tipo: 'ESTAVEL', milesimos: 500 });
  });
  it('balança dizendo "em movimento" nunca conta como estável', () => {
    const s = rodar([peso(1235, true), peso(1235, true), peso(1235, true), peso(1235, true)]);
    expect(s.every((x) => x.tipo === 'ESTABILIZANDO')).toBe(true);
  });
  it('zero = sem peso', () => {
    expect(rodar([peso(0)])[0]).toEqual({ tipo: 'SEM_PESO' });
  });
  it('instável, negativo, sobrecarga e erro zeram a contagem', () => {
    const s = rodar([peso(800), peso(800), { tipo: 'INSTAVEL' }, peso(800), peso(800), peso(800)]);
    expect(s.map((x) => x.tipo)).toEqual(['ESTABILIZANDO', 'ESTABILIZANDO', 'INSTAVEL', 'ESTABILIZANDO', 'ESTABILIZANDO', 'ESTAVEL']);
    expect(rodar([{ tipo: 'SOBRECARGA' }])[0]).toEqual({ tipo: 'SOBRECARGA' });
    expect(rodar([{ tipo: 'NEGATIVO' }])[0]).toEqual({ tipo: 'NEGATIVO' });
    expect(rodar([{ tipo: 'ERRO', motivo: 'x' }])[0]).toEqual({ tipo: 'ERRO', motivo: 'x' });
  });
});

describe('mostrar bytes (testar leitura)', () => {
  it('hexadecimal', () => expect(bytesParaHex(b(STX, '01', ETX))).toBe('02 30 31 03'));
  it('texto com controles nomeados', () => expect(bytesParaTextoVisivel(b(STX, '01', ETX, CR, LF, 0x05, 0xff))).toBe('<STX>01<ETX><CR><LF><ENQ><xFF>'));
});

// Quadros copiados do Manual do usuário Toledo 8217 (v3.16, Rev. 17, §4.6.3), balança da cliente (doc 26).
describe('Toledo 8217 (manual §4.6.3)', () => {
  const t = (q: Uint8Array) => decodificarQuadro('TOLEDO', q);
  it('P05A: [STX][PPPPP][ETX], sem ponto decimal, 3 casas (30 kg / e=5 g)', () => {
    expect(t(b(STX, '01235', ETX))).toEqual({ tipo: 'PESO', milesimos: 1235, instavel: false });
    expect(t(b(STX, '30000', ETX))).toEqual({ tipo: 'PESO', milesimos: 30000, instavel: false });
    expect(t(b(STX, '00000', ETX))).toEqual({ tipo: 'PESO', milesimos: 0, instavel: false });
    expect(t(b(STX, 'IIIII', ETX))).toEqual({ tipo: 'INSTAVEL' });
    expect(t(b(STX, 'NNNNN', ETX))).toEqual({ tipo: 'NEGATIVO' });
    expect(t(b(STX, 'SSSSS', ETX))).toEqual({ tipo: 'SOBRECARGA' });
  });
  it('P05B: [STX][S][PPDPPP][ETX], sinal espaço ou "-", ponto decimal', () => {
    expect(t(b(STX, ' 01.235', ETX))).toEqual({ tipo: 'PESO', milesimos: 1235, instavel: false });
    expect(t(b(STX, ' 00.000', ETX))).toEqual({ tipo: 'PESO', milesimos: 0, instavel: false });
    expect(t(b(STX, '-00.010', ETX))).toEqual({ tipo: 'NEGATIVO' });
    expect(t(b(STX, 'IIIIII', ETX))).toEqual({ tipo: 'INSTAVEL' });
    expect(t(b(STX, 'NNNNNN', ETX))).toEqual({ tipo: 'NEGATIVO' });
    expect(t(b(STX, 'SSSSSS', ETX))).toEqual({ tipo: 'SOBRECARGA' });
  });
  it('P05B com tara: [STX][S][PPDPPP][B][TTTDTTT][ETX] → vale o peso líquido (o primeiro)', () => {
    expect(t(b(STX, ' 01.235 00.150', ETX))).toEqual({ tipo: 'PESO', milesimos: 1235, instavel: false });
  });
  it('P07: (STX) NPPPVPPP (ETX), sinal + ou -, vírgula', () => {
    expect(t(b(STX, '+001,235', ETX))).toEqual({ tipo: 'PESO', milesimos: 1235, instavel: false });
    expect(t(b(STX, '+030,000', ETX))).toEqual({ tipo: 'PESO', milesimos: 30000, instavel: false });
    expect(t(b(STX, '-000,005', ETX))).toEqual({ tipo: 'NEGATIVO' });
    expect(t(b(STX, '+III,III', ETX))).toEqual({ tipo: 'INSTAVEL' });
    expect(t(b(STX, '+SSS,SSS', ETX))).toEqual({ tipo: 'SOBRECARGA' });
  });
  it('P07: "captura inicial de zero" (NCCCVCCC) = balança ainda ligando, não é peso', () => {
    expect(t(b(STX, '+CCC,CCC', ETX))).toEqual({ tipo: 'INSTAVEL' });
  });
  it('"-0,000" (zero com sinal) é zero, não negativo', () => {
    expect(t(b(STX, '-000,000', ETX))).toEqual({ tipo: 'PESO', milesimos: 0, instavel: false });
  });
});
