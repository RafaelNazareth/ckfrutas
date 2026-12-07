import { describe, expect, it } from 'vitest';
import { ErroValorInvalido, UNIDADES, descreverQuantidade, ehUnidade, validarQuantidade, type Unidade } from '../src/index.ts';

const inteiras: Unidade[] = ['UN', 'BANDEJA', 'CAIXA', 'COPO', 'GARRAFA', 'DUZIA'];

describe('UNIDADES (RN-PRD-08)', () => {
  it('contém as unidades informadas pela cliente: unidade, kg, bandeja, caixa, copo, garrafa', () => {
    for (const u of ['UN', 'KG', 'BANDEJA', 'CAIXA', 'COPO', 'GARRAFA']) {
      expect(ehUnidade(u)).toBe(true);
    }
  });

  it('somente KG é fracionável', () => {
    expect(UNIDADES.KG.fracionavel).toBe(true);
    for (const u of inteiras) expect(UNIDADES[u].fracionavel).toBe(false);
  });

  it('ehUnidade recusa valores desconhecidos e chaves herdadas', () => {
    for (const v of ['', 'kg', 'LITRO', 'toString', 'constructor', '__proto__', 'hasOwnProperty']) {
      expect(ehUnidade(v)).toBe(false);
    }
  });
});

describe('validarQuantidade (RF-004)', () => {
  it('kg aceita gramas', () => {
    expect(() => validarQuantidade('KG', 1350)).not.toThrow();
    expect(() => validarQuantidade('KG', 1)).not.toThrow();
    expect(() => validarQuantidade('KG', 2000)).not.toThrow();
  });

  it.each(inteiras)('%s aceita quantidade inteira', (u) => {
    expect(() => validarQuantidade(u, 1000)).not.toThrow();
    expect(() => validarQuantidade(u, 200_000)).not.toThrow();
  });

  it.each(inteiras)('%s recusa quantidade fracionada', (u) => {
    expect(() => validarQuantidade(u, 1500)).toThrow(ErroValorInvalido);
    expect(() => validarQuantidade(u, 500)).toThrow(ErroValorInvalido);
    expect(() => validarQuantidade(u, 1001)).toThrow(ErroValorInvalido);
  });

  it.each([...inteiras, 'KG' as const])('%s recusa zero e negativo', (u) => {
    expect(() => validarQuantidade(u, 0)).toThrow(ErroValorInvalido);
    expect(() => validarQuantidade(u, -1000)).toThrow(ErroValorInvalido);
    expect(() => validarQuantidade(u, -1)).toThrow(ErroValorInvalido);
  });

  it('recusa milésimos não inteiros e NaN', () => {
    expect(() => validarQuantidade('KG', 1.5)).toThrow(ErroValorInvalido);
    expect(() => validarQuantidade('KG', Number.NaN)).toThrow(ErroValorInvalido);
  });
});

describe('descreverQuantidade', () => {
  it('kg com 3 casas', () => {
    expect(descreverQuantidade('KG', 1350)).toBe('1,350 kg');
  });
  it('unidade sem casas decimais', () => {
    expect(descreverQuantidade('UN', 3000)).toBe('3 un');
    expect(descreverQuantidade('CAIXA', 200_000)).toBe('200 cx');
    expect(descreverQuantidade('BANDEJA', 1000)).toBe('1 bdj');
  });
});
