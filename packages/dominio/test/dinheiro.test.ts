import { describe, expect, it } from 'vitest';
import {
  ErroValorInvalido,
  formatarQuantidade,
  formatarReais,
  parseQuantidade,
  parseReais,
  somar,
  totalLinha,
} from '../src/index.ts';

/** Normaliza espaços (o Intl pode usar NBSP) para comparar texto exibido. */
const semNbsp = (s: string): string => s.replace(/\s/g, ' ');

describe('totalLinha (preço × quantidade, centavos × milésimos)', () => {
  it('exemplo do doc: 1,350 kg × R$ 7,99 = R$ 10,79 (10,7865 arredonda para cima)', () => {
    expect(totalLinha(799, 1350)).toBe(1079);
  });

  it('unidade inteira: 3 un × R$ 2,50 = R$ 7,50', () => {
    expect(totalLinha(250, 3000)).toBe(750);
  });

  it('1 kg × R$ 12,99 = R$ 12,99 (sem arredondar)', () => {
    expect(totalLinha(1299, 1000)).toBe(1299);
  });

  it('metade exata do centavo arredonda para cima (0,5 → 1)', () => {
    // R$ 0,01 × 0,500 kg = 0,005 → R$ 0,01
    expect(totalLinha(1, 500)).toBe(1);
    // R$ 0,03 × 0,500 kg = 0,015 → R$ 0,02
    expect(totalLinha(3, 500)).toBe(2);
  });

  it('abaixo da metade arredonda para baixo', () => {
    expect(totalLinha(1, 499)).toBe(0);
    // 0,999 kg × R$ 9,99 = 9,98001 → R$ 9,98
    expect(totalLinha(999, 999)).toBe(998);
  });

  it('acima da metade arredonda para cima', () => {
    expect(totalLinha(1, 501)).toBe(1);
    // 0,755 kg × R$ 5,49 = 4,14495 → R$ 4,14
    expect(totalLinha(549, 755)).toBe(414);
    // 2,345 kg × R$ 3,33 = 7,80885 → R$ 7,81
    expect(totalLinha(333, 2345)).toBe(781);
  });

  it('preço zero ou quantidade zero dão zero', () => {
    expect(totalLinha(0, 1350)).toBe(0);
    expect(totalLinha(799, 0)).toBe(0);
  });

  it('produto preço × quantidade fora do inteiro seguro é recusado (ErroValorInvalido), não arredondado em silêncio', () => {
    // 2^40 × 2^20 > 2^53: o produto perde precisão em ponto flutuante.
    expect(() => totalLinha(2 ** 40, 2 ** 20)).toThrow(ErroValorInvalido);
    expect(() => totalLinha(Number.MAX_SAFE_INTEGER, 1000)).toThrow(ErroValorInvalido);
  });

  it('resultado é sempre inteiro (centavos)', () => {
    for (let q = 1; q <= 3000; q += 37) {
      expect(Number.isInteger(totalLinha(799, q))).toBe(true);
    }
  });

  it('valores grandes realistas: 200 caixas × R$ 45,00 = R$ 9.000,00', () => {
    expect(totalLinha(4500, 200_000)).toBe(900_000);
  });

  it('rejeita preço ou quantidade negativos', () => {
    expect(() => totalLinha(-1, 1000)).toThrow(ErroValorInvalido);
    expect(() => totalLinha(100, -1000)).toThrow(ErroValorInvalido);
  });

  it('rejeita valores não inteiros (ponto flutuante não entra no domínio)', () => {
    expect(() => totalLinha(7.99, 1000)).toThrow(ErroValorInvalido);
    expect(() => totalLinha(799, 1.35)).toThrow(ErroValorInvalido);
    expect(() => totalLinha(Number.NaN, 1000)).toThrow(ErroValorInvalido);
    expect(() => totalLinha(799, Number.POSITIVE_INFINITY)).toThrow(ErroValorInvalido);
  });
});

describe('parseReais (texto digitado → centavos)', () => {
  it.each([
    ['12,50', 1250],
    ['12.50', 1250],
    ['12,5', 1250],
    ['12.5', 1250],
    ['7', 700],
    ['0,99', 99],
    ['0', 0],
    ['R$ 1.234,56', 123_456],
    ['R$1.234,56', 123_456],
    ['r$ 7,00', 700],
    ['  R$  10,79  ', 1079],
    ['1.234.567,89', 123_456_789],
    ['1234,56', 123_456],
    ['2000', 200_000],
  ])('"%s" → %i centavos', (texto, esperado) => {
    expect(parseReais(texto)).toBe(esperado);
  });

  // BUG: "1.000" em pt-BR é mil reais (separador de milhar). Com 3 dígitos depois do ponto
  // não pode ser decimal (máximo 2 casas). Hoje vira R$ 1,00 (100 centavos) em silêncio.
  // Cenário do cliente: pagamento de fiado de R$ 1.000 digitado como "1.000".
  it.each([
    ['1.000', 100_000],
    ['1.234', 123_400],
    ['R$ 2.000', 200_000],
    ['1.234.567', 123_456_700],
  ])('BUG: "%s" (milhar sem centavos) → %i centavos', (texto, esperado) => {
    expect(parseReais(texto)).toBe(esperado);
  });

  it.each([
    [''],
    ['   '],
    ['R$'],
    ['abc'],
    ['12,345'],
    ['12.345,6789'],
    ['1,2,3'],
    ['-5'],
    ['-5,00'],
    ['12,'],
    [',50'],
    ['1.23.4'],
    ['12a'],
    ['R$ 12,50 reais'],
    ['1e3'],
    ['NaN'],
    ['12,50,00'],
  ])('rejeita lixo: "%s"', (texto) => {
    expect(() => parseReais(texto)).toThrow(ErroValorInvalido);
  });

  it('ida e volta: formatarReais(parseReais(x)) mantém o valor', () => {
    for (const c of [0, 1, 99, 100, 1079, 123_456, 200_000]) {
      expect(parseReais(formatarReais(c))).toBe(c);
    }
  });
});

describe('formatarReais (pt-BR)', () => {
  it.each([
    [0, 'R$ 0,00'],
    [1, 'R$ 0,01'],
    [1079, 'R$ 10,79'],
    [5000, 'R$ 50,00'],
    [123_456, 'R$ 1.234,56'],
    [200_000, 'R$ 2.000,00'],
    [123_456_789, 'R$ 1.234.567,89'],
  ])('%i centavos → "%s"', (centavos, esperado) => {
    expect(semNbsp(formatarReais(centavos))).toBe(esperado);
  });

  it('usa espaço comum (não NBSP) entre R$ e o número', () => {
    expect(formatarReais(1079)).toBe('R$ 10,79');
  });

  it('valor negativo leva o sinal', () => {
    expect(semNbsp(formatarReais(-1050))).toMatch(/^-\s?R\$ 10,50$/);
  });

  it('rejeita valor não inteiro', () => {
    expect(() => formatarReais(10.5)).toThrow(ErroValorInvalido);
  });
});

describe('parseQuantidade (texto → milésimos)', () => {
  it.each([
    ['1,350', 1350],
    ['1.350', 1350],
    ['2', 2000],
    ['0,5', 500],
    ['0,05', 50],
    ['0,005', 5],
    [' 3 ', 3000],
    ['10', 10_000],
  ])('"%s" → %i', (texto, esperado) => {
    expect(parseQuantidade(texto)).toBe(esperado);
  });

  it.each([[''], ['abc'], ['1,2345'], ['-1'], ['1,'], [',5'], ['1,2,3'], ['1 kg']])(
    'rejeita "%s"',
    (texto) => {
      expect(() => parseQuantidade(texto)).toThrow(ErroValorInvalido);
    },
  );
});

describe('formatarQuantidade', () => {
  it('três casas por padrão com vírgula', () => {
    expect(formatarQuantidade(1350)).toBe('1,350');
    expect(formatarQuantidade(500)).toBe('0,500');
    expect(formatarQuantidade(2000)).toBe('2,000');
    expect(formatarQuantidade(5)).toBe('0,005');
  });

  it('zero casas para unidades inteiras', () => {
    expect(formatarQuantidade(3000, 0)).toBe('3');
  });

  it('negativos (ex.: ajuste de estoque) mantêm o sinal', () => {
    expect(formatarQuantidade(-1500)).toBe('-1,500');
    expect(formatarQuantidade(-500)).toBe('-0,500');
  });

  it('rejeita não inteiro', () => {
    expect(() => formatarQuantidade(1.5)).toThrow(ErroValorInvalido);
  });
});

describe('somar', () => {
  it('soma centavos', () => {
    expect(somar([1079, 750, 1])).toBe(1830);
  });
  it('lista vazia dá zero', () => {
    expect(somar([])).toBe(0);
  });
});
