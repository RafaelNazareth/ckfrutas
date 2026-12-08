import { describe, expect, it } from 'vitest';
import {
  centavosParaTexto,
  dataPorExtenso,
  formatarData,
  formatarDataHora,
  formatarDinheiro,
  formatarQuantidade,
  iniciais,
  milesimosParaTexto,
  saudacao,
  textoParaCentavos,
  textoParaMilesimos,
} from './formatos.ts';

describe('dinheiro', () => {
  it('formata centavos em reais', () => {
    expect(formatarDinheiro(123456)).toBe('R$ 1.234,56');
    expect(formatarDinheiro(null)).toBe('—');
  });
  it('converte texto digitado em centavos', () => {
    expect(textoParaCentavos('12,50')).toBe(1250);
    expect(textoParaCentavos('R$ 1.234,56')).toBe(123456);
    expect(textoParaCentavos('7')).toBe(700);
    expect(textoParaCentavos('')).toBeNull();
    expect(textoParaCentavos('abc')).toBeNull();
  });
  it('centavos para texto de edição', () => {
    expect(centavosParaTexto(1250)).toBe('12,50');
    expect(centavosParaTexto(123456)).toBe('1.234,56');
    expect(textoParaCentavos(centavosParaTexto(123456))).toBe(123456);
  });
});

describe('quantidade', () => {
  it('formata com unidade', () => {
    expect(formatarQuantidade(1350, 'KG')).toBe('1,350 kg');
    expect(formatarQuantidade(3000, 'UN')).toBe('3 un');
  });
  it('kg aceita fração; unidade só inteiro', () => {
    expect(textoParaMilesimos('1,35', 'KG')).toBe(1350);
    expect(textoParaMilesimos('2', 'UN')).toBe(2000);
    expect(textoParaMilesimos('1,5', 'UN')).toBeNull();
    expect(textoParaMilesimos('x', 'KG')).toBeNull();
  });
  it('milésimos para texto de edição', () => {
    expect(milesimosParaTexto(1350, 'KG')).toBe('1,35');
    expect(milesimosParaTexto(2000, 'KG')).toBe('2');
    expect(milesimosParaTexto(3000, 'UN')).toBe('3');
  });
});

describe('datas no fuso da loja', () => {
  it('instante UTC de madrugada ainda é o dia anterior em São Paulo', () => {
    expect(formatarData('2026-11-05T02:00:00Z')).toBe('04/11/2026');
    expect(formatarData('2026-11-05')).toBe('05/11/2026');
  });
  it('data e hora', () => {
    expect(formatarDataHora('2026-11-05T17:30:00Z')).toBe('05/11/2026 14:30');
  });
  it('saudação pelo horário da loja', () => {
    expect(saudacao(new Date('2026-11-05T12:00:00Z'))).toBe('Bom dia'); // 09:00
    expect(saudacao(new Date('2026-11-05T18:00:00Z'))).toBe('Boa tarde'); // 15:00
    expect(saudacao(new Date('2026-11-05T23:00:00Z'))).toBe('Boa noite'); // 20:00
  });
});

describe('dataPorExtenso', () => {
  it('usa o fuso da loja e começa com maiúscula', () => {
    // 02:00 UTC de 05/11 ainda é quarta, 04/11, em São Paulo.
    expect(dataPorExtenso(new Date('2026-11-05T02:00:00Z'))).toBe('Quarta-feira, 4 de novembro');
  });
});

describe('iniciais', () => {
  it('primeira e última palavra, em maiúsculas', () => {
    expect(iniciais('maria da silva')).toBe('MS');
    expect(iniciais('  Ketlyn  ')).toBe('KE');
    expect(iniciais('Bruna (caixa)')).toBe('BC');
    expect(iniciais('Joana - contabilidade')).toBe('JC');
    expect(iniciais('Jo')).toBe('JO');
    expect(iniciais('A')).toBe('A');
    expect(iniciais('   ')).toBe('?');
  });
});
