import { describe, expect, it } from 'vitest';
import { ErroApi } from '../../api/cliente.ts';
import {
  CHAVE_NOTAS_PENDENTES,
  classificarFalhaEmissao,
  guardarNotaPendente,
  lerNotasPendentes,
  MAXIMO_PENDENTES,
  notaFicouPendente,
  tirarNotaPendente,
} from './notaFiscal.ts';

function armazem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

describe('notas pendentes do caixa (venda nunca bloqueia)', () => {
  it('guarda, troca o CPF da mesma venda e tira', () => {
    const s = armazem();
    guardarNotaPendente(s, { vendaId: 'a', sequencia: 1, documento: null, desde: 'x' });
    guardarNotaPendente(s, { vendaId: 'b', sequencia: 2, documento: '52998224725', desde: 'x' });
    guardarNotaPendente(s, { vendaId: 'a', sequencia: 1, documento: '11222333000181', desde: 'y' });
    expect(lerNotasPendentes(s).map((p) => [p.vendaId, p.documento])).toEqual([
      ['b', '52998224725'],
      ['a', '11222333000181'],
    ]);
    expect(tirarNotaPendente(s, 'b').map((p) => p.vendaId)).toEqual(['a']);
  });
  it('limite e dados estragados', () => {
    const s = armazem();
    for (let i = 0; i < MAXIMO_PENDENTES + 5; i++) guardarNotaPendente(s, { vendaId: String(i), sequencia: i, documento: null, desde: 'x' });
    expect(lerNotasPendentes(s)).toHaveLength(MAXIMO_PENDENTES);
    s.m.set(CHAVE_NOTAS_PENDENTES, '{quebrado');
    expect(lerNotasPendentes(s)).toEqual([]);
    expect(lerNotasPendentes(null)).toEqual([]);
  });
  it('classifica a falha', () => {
    expect(classificarFalhaEmissao(new ErroApi(0, 'sem rede'))).toBe('TENTAR_DEPOIS');
    expect(classificarFalhaEmissao(new ErroApi(404, 'venda não encontrada'))).toBe('TENTAR_DEPOIS');
    expect(classificarFalhaEmissao(new ErroApi(503, 'banco'))).toBe('TENTAR_DEPOIS');
    expect(classificarFalhaEmissao(new ErroApi(400, 'CPF inválido'))).toBe('RECUSADA');
    expect(notaFicouPendente('PENDENTE')).toBe(true);
    expect(notaFicouPendente('REJEITADA')).toBe(false);
    expect(notaFicouPendente('AUTORIZADA')).toBe(false);
  });
});
