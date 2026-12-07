import { describe, expect, it } from 'vitest';
import {
  CODIGO_CURTO_MAX,
  codigoCurtoDoEan,
  digitoVerificadorEan,
  eanDoLivrinho,
  eanValido,
  interpretarEntradaCaixa,
  validarCodigoCurto,
} from '../src/index.ts';

/**
 * EANs reais/validados à mão (pesos GS1: posições ímpares ×1, pares ×3, da esquerda, no EAN-13).
 *  7891000100103: 7+24+9+3+0+0+0+3+0+0+1+0 = 47 → DV 3
 *  4006381333931: exemplo clássico GS1/Wikipedia
 *  5901234123457: exemplo clássico GS1/Wikipedia
 *  96385074 / 73513537: EAN-8 de exemplo GS1/Wikipedia
 * Livrinho, código 12: "290001200000" → 2+27+0+0+0+3+2+0+0+0+0+0 = 34 → DV 6 → 2900012000006
 */
const EAN13_VALIDOS = ['7891000100103', '4006381333931', '5901234123457'];
const EAN8_VALIDOS = ['96385074', '73513537'];

describe('digitoVerificadorEan / eanValido (T-CXA-05)', () => {
  it('calcula o DV de EAN-13 e EAN-8 conhecidos', () => {
    expect(digitoVerificadorEan('789100010010')).toBe(3);
    expect(digitoVerificadorEan('400638133393')).toBe(1);
    expect(digitoVerificadorEan('590123412345')).toBe(7);
    expect(digitoVerificadorEan('9638507')).toBe(4);
    expect(digitoVerificadorEan('7351353')).toBe(7);
  });

  it('DV 0 quando a soma já é múltiplo de 10', () => {
    expect(digitoVerificadorEan('290000100000')).toBe(0);
  });

  it.each([...EAN13_VALIDOS, ...EAN8_VALIDOS])('aceita EAN válido %s', (ean) => {
    expect(eanValido(ean)).toBe(true);
  });

  it.each(EAN13_VALIDOS)('recusa %s com qualquer outro dígito verificador', (ean) => {
    const dv = Number(ean.at(-1));
    for (let d = 0; d <= 9; d++) {
      if (d === dv) continue;
      expect(eanValido(ean.slice(0, -1) + d)).toBe(false);
    }
  });

  it('recusa troca de dois dígitos adjacentes (erro de digitação comum)', () => {
    expect(eanValido('7891000101003')).toBe(false);
  });

  it.each(['', '123', '789100010010', '78910001001033', '7891000l00103', ' 7891000100103', '9638507', 'abcdefgh'])(
    'recusa tamanho/caractere inválido: "%s"',
    (ean) => {
      expect(eanValido(ean)).toBe(false);
    },
  );

  it('digitoVerificadorEan exige 7 ou 12 dígitos', () => {
    expect(() => digitoVerificadorEan('123')).toThrow();
    expect(() => digitoVerificadorEan('78910001001a')).toThrow();
    expect(() => digitoVerificadorEan('7891000100103')).toThrow();
  });
});

describe('código curto (PLU do livrinho)', () => {
  it('faixa 1 a 99999', () => {
    expect(CODIGO_CURTO_MAX).toBe(99_999);
    expect(() => validarCodigoCurto(1)).not.toThrow();
    expect(() => validarCodigoCurto(99_999)).not.toThrow();
    expect(() => validarCodigoCurto(0)).toThrow();
    expect(() => validarCodigoCurto(-1)).toThrow();
    expect(() => validarCodigoCurto(100_000)).toThrow();
    expect(() => validarCodigoCurto(1.5)).toThrow();
    expect(() => validarCodigoCurto(Number.NaN)).toThrow();
  });
});

describe('EAN-13 do livrinho: "29" + código(5) + "00000" + DV', () => {
  it('código 12 → 2900012000006', () => {
    expect(eanDoLivrinho(12)).toBe('2900012000006');
  });

  it('código 1 → 2900001000000 e 99999 → 2999999000000', () => {
    expect(eanDoLivrinho(1)).toBe('2900001000000');
    expect(eanDoLivrinho(99_999)).toBe('2999999000000');
  });

  it('estrutura e validade para vários códigos', () => {
    for (const c of [1, 2, 3, 10, 12, 123, 4567, 50_000, 99_999]) {
      const ean = eanDoLivrinho(c);
      expect(ean).toHaveLength(13);
      expect(ean.startsWith('29')).toBe(true);
      expect(ean.slice(2, 7)).toBe(String(c).padStart(5, '0'));
      expect(ean.slice(7, 12)).toBe('00000');
      expect(eanValido(ean)).toBe(true);
    }
  });

  it('ida e volta: ler o EAN do livrinho devolve o código curto', () => {
    for (let c = 1; c <= 99_999; c += 997) {
      expect(codigoCurtoDoEan(eanDoLivrinho(c))).toBe(c);
    }
    expect(codigoCurtoDoEan(eanDoLivrinho(99_999))).toBe(99_999);
  });

  it('recusa gerar para código fora da faixa', () => {
    expect(() => eanDoLivrinho(0)).toThrow();
    expect(() => eanDoLivrinho(100_000)).toThrow();
  });

  it('codigoCurtoDoEan devolve null para EAN de fábrica, EAN-8, DV errado ou formato diferente', () => {
    expect(codigoCurtoDoEan('7891000100103')).toBeNull();
    expect(codigoCurtoDoEan('96385074')).toBeNull();
    expect(codigoCurtoDoEan('2900012000003')).toBeNull(); // DV errado (o certo é 6)
    expect(codigoCurtoDoEan('2900000000004')).toBeNull(); // código 0 não existe
    // prefixo 29 mas com algo no campo "00000" (ex.: etiqueta de balança com peso/preço)
    const comPeso = '290001201350';
    expect(codigoCurtoDoEan(comPeso + digitoVerificadorEan(comPeso))).toBeNull();
    // prefixo 20 (outro uso interno) não é do livrinho
    const prefixo20 = '200001200000';
    expect(codigoCurtoDoEan(prefixo20 + digitoVerificadorEan(prefixo20))).toBeNull();
  });
});

describe('interpretarEntradaCaixa', () => {
  it('número curto digitado → código curto sem quantidade', () => {
    expect(interpretarEntradaCaixa('12')).toEqual({ tipo: 'CODIGO_CURTO', codigo: 12, quantidade: null });
    expect(interpretarEntradaCaixa('1')).toEqual({ tipo: 'CODIGO_CURTO', codigo: 1, quantidade: null });
    expect(interpretarEntradaCaixa('99999')).toEqual({ tipo: 'CODIGO_CURTO', codigo: 99_999, quantidade: null });
  });

  it('ignora espaços em volta', () => {
    expect(interpretarEntradaCaixa('  12 ')).toEqual({ tipo: 'CODIGO_CURTO', codigo: 12, quantidade: null });
  });

  it('zeros à esquerda: "00012" → 12', () => {
    expect(interpretarEntradaCaixa('00012')).toEqual({ tipo: 'CODIGO_CURTO', codigo: 12, quantidade: null });
  });

  it('código 0 é inválido', () => {
    expect(interpretarEntradaCaixa('0').tipo).toBe('INVALIDA');
    expect(interpretarEntradaCaixa('00000').tipo).toBe('INVALIDA');
  });

  it('número com 6 ou 7 dígitos (não é PLU nem EAN) é inválido', () => {
    expect(interpretarEntradaCaixa('100000').tipo).toBe('INVALIDA');
    expect(interpretarEntradaCaixa('1234567').tipo).toBe('INVALIDA');
  });

  it.each(['3*12', '3x12', '3X12', '3 * 12', '3 x 12'])('"%s" → 3 unidades do código 12', (t) => {
    expect(interpretarEntradaCaixa(t)).toEqual({ tipo: 'CODIGO_CURTO', codigo: 12, quantidade: 3000 });
  });

  it('"1,5*7" e "1.5*7" → 1,5 kg do código 7', () => {
    expect(interpretarEntradaCaixa('1,5*7')).toEqual({ tipo: 'CODIGO_CURTO', codigo: 7, quantidade: 1500 });
    expect(interpretarEntradaCaixa('1.5*7')).toEqual({ tipo: 'CODIGO_CURTO', codigo: 7, quantidade: 1500 });
  });

  it('"1,350x1" → 1,350 kg', () => {
    expect(interpretarEntradaCaixa('1,350x1')).toEqual({ tipo: 'CODIGO_CURTO', codigo: 1, quantidade: 1350 });
  });

  it('quantidade zero é inválida', () => {
    expect(interpretarEntradaCaixa('0*12').tipo).toBe('INVALIDA');
    expect(interpretarEntradaCaixa('0,000*12').tipo).toBe('INVALIDA');
  });

  it('quantidade com mais de 3 casas é inválida', () => {
    expect(interpretarEntradaCaixa('1,2345*7').tipo).not.toBe('CODIGO_CURTO');
  });

  it('quantidade × código 0 é inválido', () => {
    expect(interpretarEntradaCaixa('3*0').tipo).toBe('INVALIDA');
  });

  it('quantidade × texto é inválido (não vira busca)', () => {
    expect(interpretarEntradaCaixa('3*morango').tipo).toBe('INVALIDA');
  });

  it('EAN do livrinho lido pelo leitor → código curto', () => {
    expect(interpretarEntradaCaixa('2900012000006')).toEqual({ tipo: 'CODIGO_CURTO', codigo: 12, quantidade: null });
    expect(interpretarEntradaCaixa(eanDoLivrinho(3))).toEqual({ tipo: 'CODIGO_CURTO', codigo: 3, quantidade: null });
  });

  it('quantidade × EAN do livrinho', () => {
    expect(interpretarEntradaCaixa('2*2900012000006')).toEqual({ tipo: 'CODIGO_CURTO', codigo: 12, quantidade: 2000 });
  });

  it('EAN do livrinho com DV errado é inválido', () => {
    expect(interpretarEntradaCaixa('2900012000003').tipo).toBe('INVALIDA');
  });

  it.each(EAN13_VALIDOS)('EAN-13 de fábrica válido %s → EAN', (ean) => {
    expect(interpretarEntradaCaixa(ean)).toEqual({ tipo: 'EAN', codigo: ean, quantidade: null });
  });

  it.each(EAN8_VALIDOS)('EAN-8 de fábrica válido %s → EAN', (ean) => {
    expect(interpretarEntradaCaixa(ean)).toEqual({ tipo: 'EAN', codigo: ean, quantidade: null });
  });

  it('quantidade × EAN de fábrica', () => {
    expect(interpretarEntradaCaixa('6*7891000100103')).toEqual({ tipo: 'EAN', codigo: '7891000100103', quantidade: 6000 });
  });

  it('EAN-13/EAN-8 com DV errado é inválido (T-CXA-05)', () => {
    expect(interpretarEntradaCaixa('7891000100104').tipo).toBe('INVALIDA');
    expect(interpretarEntradaCaixa('96385075').tipo).toBe('INVALIDA');
  });

  it.each(['morango', 'Maçã', 'leite de vaca', 'queijo minas'])('texto "%s" → busca por nome', (t) => {
    expect(interpretarEntradaCaixa(t)).toEqual({ tipo: 'BUSCA', termo: t });
  });

  it('busca devolve o termo sem espaços nas pontas', () => {
    expect(interpretarEntradaCaixa('  morango  ')).toEqual({ tipo: 'BUSCA', termo: 'morango' });
  });

  it('vazio ou só espaços é inválido', () => {
    expect(interpretarEntradaCaixa('').tipo).toBe('INVALIDA');
    expect(interpretarEntradaCaixa('   ').tipo).toBe('INVALIDA');
  });

  it('quantidade negativa nunca vira item de venda', () => {
    expect(interpretarEntradaCaixa('-3*12').tipo).not.toBe('CODIGO_CURTO');
  });
});
