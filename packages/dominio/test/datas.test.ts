import { describe, expect, it } from 'vitest';
import { FUSO_LOJA, dataLocal, diaDaSemana, formatarDataBR, somarDias } from '../src/index.ts';

describe('dataLocal (fuso da loja, RN-REL-07)', () => {
  it('fuso é America/Sao_Paulo', () => {
    expect(FUSO_LOJA).toBe('America/Sao_Paulo');
  });

  it('2026-11-10T01:30:00Z ainda é segunda 2026-11-09 em São Paulo', () => {
    expect(dataLocal('2026-11-10T01:30:00Z')).toBe('2026-11-09');
  });

  it('T-REL-02: venda das 23h50 conta no dia em que ocorreu, mesmo sincronizada depois', () => {
    // 23:50 de 05/11 em SP = 02:50Z de 06/11
    expect(dataLocal('2026-11-06T02:50:00Z')).toBe('2026-11-05');
    expect(dataLocal('2026-11-05T23:50:00-03:00')).toBe('2026-11-05');
  });

  it('virada do dia local acontece às 03:00Z', () => {
    expect(dataLocal('2026-11-10T02:59:59Z')).toBe('2026-11-09');
    expect(dataLocal('2026-11-10T03:00:00Z')).toBe('2026-11-10');
  });

  it('aceita Date', () => {
    expect(dataLocal(new Date('2026-11-10T01:30:00Z'))).toBe('2026-11-09');
  });

  it('virada de ano no fuso local', () => {
    expect(dataLocal('2027-01-01T02:00:00Z')).toBe('2026-12-31');
  });

  it('rejeita instante inválido', () => {
    expect(() => dataLocal('não é data')).toThrow();
    expect(() => dataLocal(new Date(Number.NaN))).toThrow();
  });
});

describe('diaDaSemana', () => {
  it.each([
    ['2026-11-08', 0], // domingo
    ['2026-11-09', 1], // segunda
    ['2026-11-10', 2], // terça
    ['2026-11-11', 3],
    ['2026-11-12', 4],
    ['2026-11-13', 5],
    ['2026-11-14', 6], // sábado
    ['2026-11-05', 4], // hoje (05/11/2026) é quinta
  ])('%s → %i', (data, dow) => {
    expect(diaDaSemana(data)).toBe(dow);
  });

  it('rejeita formato errado', () => {
    expect(() => diaDaSemana('09/11/2026')).toThrow();
    expect(() => diaDaSemana('2026-11-9')).toThrow();
  });

  // BUG: datas que não existem no calendário passam pela validação (só regex) e "rolam"
  // para o mês seguinte (2026-02-30 vira 2026-03-02), ou geram NaN/RangeError.
  it('BUG: rejeita datas inexistentes no calendário', () => {
    expect(() => diaDaSemana('2026-02-30')).toThrow();
    expect(() => diaDaSemana('2026-13-01')).toThrow();
    expect(() => somarDias('2026-02-30', 0)).toThrow();
  });
});

describe('somarDias', () => {
  it('soma e subtrai atravessando mês e ano', () => {
    expect(somarDias('2026-11-09', 1)).toBe('2026-11-10');
    expect(somarDias('2026-11-30', 1)).toBe('2026-12-01');
    expect(somarDias('2026-12-31', 1)).toBe('2027-01-01');
    expect(somarDias('2026-03-01', -1)).toBe('2026-02-28');
    expect(somarDias('2028-03-01', -1)).toBe('2028-02-29');
    expect(somarDias('2026-11-10', -7)).toBe('2026-11-03');
    expect(somarDias('2026-11-10', 0)).toBe('2026-11-10');
  });
});

describe('formatarDataBR', () => {
  it('AAAA-MM-DD → DD/MM/AAAA', () => {
    expect(formatarDataBR('2026-11-09')).toBe('09/11/2026');
  });
  it('rejeita formato errado', () => {
    expect(() => formatarDataBR('2026/11/09')).toThrow();
  });
});
