import { describe, expect, it } from 'vitest';
import { abaixoDoMinimo, faltaParaMinimo, listaReposicao, validarEstoqueMinimo } from '../src/index.ts';

describe('estoque mínimo (alerta de reposição)', () => {
  it('sem mínimo cadastrado nunca alerta', () => {
    expect(abaixoDoMinimo(0, null)).toBe(false);
    expect(abaixoDoMinimo(-5000, undefined)).toBe(false);
  });

  it('alerta quando o saldo está igual ou abaixo do mínimo', () => {
    expect(abaixoDoMinimo(5000, 5000)).toBe(true);
    expect(abaixoDoMinimo(4999, 5000)).toBe(true);
    expect(abaixoDoMinimo(5001, 5000)).toBe(false);
    expect(abaixoDoMinimo(-1000, 0)).toBe(true);
  });

  it('quanto falta para voltar ao mínimo (nunca negativo)', () => {
    expect(faltaParaMinimo(2000, 5000)).toBe(3000);
    expect(faltaParaMinimo(-1000, 5000)).toBe(6000);
    expect(faltaParaMinimo(8000, 5000)).toBe(0);
    expect(faltaParaMinimo(0, null)).toBe(0);
  });

  it('valida o mínimo pela unidade: kg aceita gramas, os demais só inteiro; vazio = sem mínimo', () => {
    expect(validarEstoqueMinimo('KG', 1500)).toBe(1500);
    expect(validarEstoqueMinimo('BANDEJA', 3000)).toBe(3000);
    expect(validarEstoqueMinimo('KG', 0)).toBe(0);
    expect(validarEstoqueMinimo('KG', null)).toBeNull();
    expect(() => validarEstoqueMinimo('BANDEJA', 1500)).toThrow(/inteir/);
    expect(() => validarEstoqueMinimo('KG', -1)).toThrow();
    expect(() => validarEstoqueMinimo('KG', 1.5)).toThrow();
  });

  it('lista de reposição: só ativos abaixo do mínimo, os mais longe do mínimo primeiro', () => {
    const p = (id: string, saldo: number, minimo: number | null, ativo = true) => ({
      id,
      ativo,
      saldoMilesimos: saldo,
      estoqueMinimoMilesimos: minimo,
    });
    const lista = listaReposicao([
      p('a', 10_000, 5000),
      p('b', 4000, 5000),
      p('c', 0, 10_000),
      p('d', 0, null),
      p('e', 0, 5000, false),
      p('f', 5000, 5000),
    ]);
    expect(lista.map((x) => x.id)).toEqual(['c', 'b', 'f']);
  });
});
