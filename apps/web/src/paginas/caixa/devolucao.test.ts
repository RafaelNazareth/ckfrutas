import { describe, expect, it } from 'vitest';
import { itensParaDevolver, montarDevolucao, previaValorDevolucao } from './devolucao.ts';
import type { VendaDetalhe } from './fechamento.ts';

const venda = {
  subtotalCentavos: 3600,
  totalCentavos: 3600,
  devolvidoCentavos: 0,
  itens: [
    { id: 'i1', nome: 'Morango', unidade: 'BANDEJA', quantidadeMilesimos: 2000, subtotalCentavos: 2400, devolvidoMilesimos: 0 },
    { id: 'i2', nome: 'Laranja', unidade: 'KG', quantidadeMilesimos: 1500, subtotalCentavos: 1200, devolvidoMilesimos: 1500 },
    { nome: 'Sem id (API antiga)', unidade: 'UN', quantidadeMilesimos: 1000, subtotalCentavos: 0 },
  ],
} as unknown as VendaDetalhe;

describe('devolução de itens (tela)', () => {
  it('lista só o que ainda dá para devolver', () => {
    expect(itensParaDevolver(venda)).toEqual([
      { id: 'i1', nome: 'Morango', unidade: 'BANDEJA', vendidoMilesimos: 2000, devolvidoMilesimos: 0, restanteMilesimos: 2000 },
    ]);
  });

  it('monta o corpo só com as quantidades escolhidas; confere motivo, máximo e unidade inteira', () => {
    const itens = itensParaDevolver(venda);
    expect(montarDevolucao(itens, { i1: 1000 }, '  fruta passada ', 'dev-1')).toEqual({
      ok: true,
      corpo: { id: 'dev-1', motivo: 'fruta passada', itens: [{ itemId: 'i1', quantidadeMilesimos: 1000 }] },
    });
    expect(montarDevolucao(itens, {}, 'x', 'd')).toEqual({
      ok: false,
      erros: { itens: 'Escolha pelo menos um item e a quantidade', motivo: 'Escreva o motivo (mínimo 3 letras)' },
    });
    expect(montarDevolucao(itens, { i1: 3000 }, 'motivo', 'd')).toMatchObject({ ok: false, erros: { 'item.i1': 'Mais do que dá para devolver' } });
    expect(montarDevolucao(itens, { i1: 500 }, 'motivo', 'd')).toMatchObject({ ok: false, erros: { 'item.i1': 'Use número inteiro de bandeja' } });
  });

  it('prévia do valor (desconto rateado como na API)', () => {
    expect(previaValorDevolucao(venda, [{ itemId: 'i1', quantidadeMilesimos: 1000 }])).toBe(1200);
    expect(previaValorDevolucao({ ...venda, totalCentavos: 3240 }, [{ itemId: 'i1', quantidadeMilesimos: 1000 }])).toBe(1080);
    expect(previaValorDevolucao(venda, [])).toBe(0);
    expect(previaValorDevolucao(venda, [{ itemId: 'i1', quantidadeMilesimos: 9000 }])).toBeNull();
  });
});
