import { describe, expect, it } from 'vitest';
import { montarResumo } from '@frutas/dominio';
import { contarParaRepor, fatiasPorCanal, fatiasPorForma, produtosEmAlerta, resumoFiado, ticketMedio, ultimos30Dias } from './painel.ts';

describe('últimos 30 dias', () => {
  it('30 dias contando hoje', () => {
    expect(ultimos30Dias('2026-12-08')).toEqual({ de: '2026-11-09', ate: '2026-12-08' });
  });
  it('fatias por canal na ordem balcão, atacado, site', () => {
    const r = montarResumo({ BALCAO: { totalCentavos: 2500, quantidade: 5 }, ATACADO: { totalCentavos: 7500, quantidade: 2 } });
    expect(fatiasPorCanal(r).map((f) => [f.rotulo, f.valorCentavos, f.fracao])).toEqual([
      ['Balcão', 2500, 0.25],
      ['Atacado', 7500, 0.75],
      ['Site', 0, 0],
    ]);
  });
});

const saldo = (nome: string, saldoCentavos: number) => ({
  clienteId: nome,
  nome,
  tipo: 'ATACADO' as const,
  saldoCentavos,
  ultimoLancamentoEm: '2026-11-01T12:00:00Z',
});

describe('resumoFiado', () => {
  it('soma só quem deve e ordena do maior para o menor', () => {
    const r = resumoFiado([saldo('A', 1000), saldo('B', 0), saldo('C', 5000), saldo('D', -200)], 2);
    expect(r.totalCentavos).toBe(6000);
    expect(r.quantidadeDevedores).toBe(2);
    expect(r.maiores.map((s) => s.nome)).toEqual(['C', 'A']);
  });

  it('lista vazia', () => {
    expect(resumoFiado(undefined, 5)).toEqual({ totalCentavos: 0, quantidadeDevedores: 0, maiores: [] });
  });
});

describe('produtosEmAlerta', () => {
  const p = (nome: string, saldoMilesimos: number, esgotadoManual = false, ativo = true) => ({ id: nome, nome, saldoMilesimos, esgotadoManual, ativo });

  it('pega ativos zerados, negativos ou marcados esgotados; negativos primeiro', () => {
    const r = produtosEmAlerta([p('ok', 5000), p('zero', 0), p('neg', -1000), p('marcado', 3000, true), p('inativo', 0, false, false)]);
    expect(r.map((x) => x.nome)).toEqual(['neg', 'zero', 'marcado']);
  });

  it('inclui quem está no estoque mínimo ou abaixo e conta os que precisam repor', () => {
    const lista = [
      { ...p('acima', 9000), estoqueMinimoMilesimos: 5000 },
      { ...p('repor', 4000), estoqueMinimoMilesimos: 5000 },
      { ...p('semMinimo', 4000), estoqueMinimoMilesimos: null },
      { ...p('inativo', 1000, false, false), estoqueMinimoMilesimos: 5000 },
    ];
    expect(produtosEmAlerta(lista).map((x) => x.nome)).toEqual(['repor']);
    expect(contarParaRepor(lista)).toBe(1);
  });
});

describe('fatiasPorForma', () => {
  it('ignora formas zeradas, calcula a fração e ordena pelo valor', () => {
    const r = fatiasPorForma({ DINHEIRO: 3000, PIX: 7000, CARTAO_DEBITO: 0, CARTAO_CREDITO: 0, FIADO: 0 });
    expect(r).toEqual([
      { forma: 'PIX', rotulo: 'Pix', valorCentavos: 7000, fracao: 0.7 },
      { forma: 'DINHEIRO', rotulo: 'Dinheiro', valorCentavos: 3000, fracao: 0.3 },
    ]);
  });

  it('não conta FIADO como recebido', () => {
    const r = fatiasPorForma({ DINHEIRO: 1000, PIX: 0, CARTAO_DEBITO: 0, CARTAO_CREDITO: 0, FIADO: 3000 });
    expect(r).toEqual([{ forma: 'DINHEIRO', rotulo: 'Dinheiro', valorCentavos: 1000, fracao: 1 }]);
    expect(fatiasPorForma({ DINHEIRO: 0, PIX: 0, CARTAO_DEBITO: 0, CARTAO_CREDITO: 0, FIADO: 3000 })).toEqual([]);
  });

  it('tudo zerado: lista vazia', () => {
    expect(fatiasPorForma({ DINHEIRO: 0, PIX: 0, CARTAO_DEBITO: 0, CARTAO_CREDITO: 0, FIADO: 0 })).toEqual([]);
  });
});

describe('ticketMedio', () => {
  it('arredonda para o centavo e evita divisão por zero', () => {
    expect(ticketMedio(1000, 3)).toBe(333);
    expect(ticketMedio(0, 0)).toBe(0);
  });
});
