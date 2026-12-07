import { describe, expect, it } from 'vitest';
import { matrizQr, textoPixDemonstracao } from './qr.ts';

describe('matrizQr (QR Code de verdade, lido por qualquer câmera)', () => {
  it('gera matriz quadrada com os três "olhos" de posição', () => {
    const m = matrizQr('CK FRUTAS - PIX DE DEMONSTRACAO - PEDIDO 40 - R$ 23,90');
    expect(m.length).toBeGreaterThanOrEqual(21);
    expect(m.every((linha) => linha.length === m.length)).toBe(true);
    // canto superior esquerdo do olho: borda escura 7x7
    expect(m[0]!.slice(0, 7).every(Boolean)).toBe(true);
    expect(m[m.length - 1]![0]).toBe(true);
    expect(m[0]![m.length - 1]).toBe(true);
  });
  it('mesmo texto, mesmo desenho; texto diferente, desenho diferente', () => {
    expect(matrizQr('a')).toEqual(matrizQr('a'));
    expect(matrizQr('pedido 1')).not.toEqual(matrizQr('pedido 2'));
  });
});

describe('textoPixDemonstracao', () => {
  it('traz loja, pedido e valor, e não é um Pix válido (sem cabeçalho EMV 000201)', () => {
    const t = textoPixDemonstracao(40, 2390);
    expect(t).toContain('PEDIDO 40');
    expect(t).toContain('R$ 23,90');
    expect(t).toContain('NAO PAGAR');
    expect(t.startsWith('000201')).toBe(false);
  });
});
