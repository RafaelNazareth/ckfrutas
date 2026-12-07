import { describe, expect, it } from 'vitest';
import { digitoVerificadorEan, eanDoLivrinho } from '@frutas/dominio';
import { barrasEan13, completarEan13, modulosEan13, ZONA_SILENCIO_DIREITA, ZONA_SILENCIO_ESQUERDA } from './ean13.ts';

// Tabelas da norma GS1 (escritas aqui de novo, de propósito, para conferir a implementação).
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const PARIDADE = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** Leitor de mentira: transforma os 95 módulos de volta em 13 dígitos (como o leitor do caixa faria). */
function lerModulos(m: string): string {
  expect(m).toHaveLength(95);
  expect(m.slice(0, 3)).toBe('101');
  expect(m.slice(45, 50)).toBe('01010');
  expect(m.slice(92)).toBe('101');
  let paridade = '';
  let esquerda = '';
  for (let i = 0; i < 6; i++) {
    const p = m.slice(3 + i * 7, 10 + i * 7);
    const l = L.indexOf(p);
    const g = G.indexOf(p);
    expect(l >= 0 || g >= 0).toBe(true);
    paridade += l >= 0 ? 'L' : 'G';
    esquerda += String(l >= 0 ? l : g);
  }
  let direita = '';
  for (let i = 0; i < 6; i++) {
    const d = R.indexOf(m.slice(50 + i * 7, 57 + i * 7));
    expect(d).toBeGreaterThanOrEqual(0);
    direita += String(d);
  }
  const primeiro = PARIDADE.indexOf(paridade);
  expect(primeiro).toBeGreaterThanOrEqual(0);
  return `${primeiro}${esquerda}${direita}`;
}

describe('EAN-13 do livrinho', () => {
  it('tabelas: R é o inverso de L e G é R espelhado (propriedade da norma)', () => {
    for (let d = 0; d < 10; d++) {
      expect(R[d]).toBe(L[d]!.replace(/./g, (b) => (b === '1' ? '0' : '1')));
      expect(G[d]).toBe([...R[d]!].reverse().join(''));
    }
  });

  it('codifica um EAN conhecido (7891000315507) módulo a módulo', () => {
    const esperado =
      '101' +
      // 7 → paridade LGLGLG para 8 9 1 0 0 0
      L[8] +
      G[9] +
      L[1] +
      G[0] +
      L[0] +
      G[0] +
      '01010' +
      R[3] +
      R[1] +
      R[5] +
      R[5] +
      R[0] +
      R[7] +
      '101';
    expect(modulosEan13('7891000315507')).toBe(esperado);
    expect(lerModulos(modulosEan13('7891000315507'))).toBe('7891000315507');
  });

  it('ida e volta: o que é desenhado é lido igual (vários primeiros dígitos)', () => {
    for (const ean of [
      '4006381333931',
      '0012345678905',
      '2900012000006',
      '9780306406157',
      eanDoLivrinho(1),
      eanDoLivrinho(99999),
    ]) {
      expect(lerModulos(modulosEan13(ean))).toBe(ean);
    }
  });

  it('dígito verificador confere com o @frutas/dominio', () => {
    expect(completarEan13('789100031550')).toBe('7891000315507');
    for (const base of ['290000100000', '290001200000', '400638133393', '123456789012']) {
      expect(completarEan13(base)).toBe(base + digitoVerificadorEan(base));
    }
  });

  it('recusa código inválido (tamanho, letra, dígito errado)', () => {
    expect(() => modulosEan13('7891000315508')).toThrow(/verificador/);
    expect(() => modulosEan13('12345')).toThrow();
    expect(() => modulosEan13('78910003155a7')).toThrow();
    expect(() => completarEan13('12')).toThrow();
  });

  it('barras: retângulos pretos contíguos, com zona de silêncio e guardas mais compridas', () => {
    const { barras, larguraTotal } = barrasEan13('7891000315507');
    expect(larguraTotal).toBe(ZONA_SILENCIO_ESQUERDA + 95 + ZONA_SILENCIO_DIREITA);
    // Soma das larguras = número de módulos pretos.
    const pretos = [...modulosEan13('7891000315507')].filter((b) => b === '1').length;
    expect(barras.reduce((s, b) => s + b.largura, 0)).toBe(pretos);
    // Primeira barra começa depois da zona de silêncio e é guarda.
    expect(barras[0]).toEqual({ x: ZONA_SILENCIO_ESQUERDA, largura: 1, guarda: true });
    expect(barras.at(-1)).toEqual({ x: ZONA_SILENCIO_ESQUERDA + 94, largura: 1, guarda: true });
    // 2 guardas no início, 2 no meio, 2 no fim.
    expect(barras.filter((b) => b.guarda)).toHaveLength(6);
    // Nada sai da zona útil.
    for (const b of barras) {
      expect(b.x).toBeGreaterThanOrEqual(ZONA_SILENCIO_ESQUERDA);
      expect(b.x + b.largura).toBeLessThanOrEqual(ZONA_SILENCIO_ESQUERDA + 95);
    }
  });
});
