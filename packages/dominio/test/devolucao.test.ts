import { describe, expect, it } from 'vitest';
import { calcularDevolucao, type EntradaDevolucao } from '../src/index.ts';

function entrada(over: Partial<EntradaDevolucao> = {}): EntradaDevolucao {
  return {
    subtotalVendaCentavos: 3000,
    totalVendaCentavos: 3000,
    itens: [
      { itemId: 'i1', nome: 'Morango', unidade: 'BANDEJA', quantidadeMilesimos: 2000, subtotalCentavos: 2400, devolvidoMilesimos: 0 },
      { itemId: 'i2', nome: 'Laranja', unidade: 'KG', quantidadeMilesimos: 1500, subtotalCentavos: 600, devolvidoMilesimos: 0 },
    ],
    pagamentos: [{ pagamentoId: 'p1', forma: 'DINHEIRO', valorCentavos: 3000, devolvidoCentavos: 0 }],
    pedido: [{ itemId: 'i1', quantidadeMilesimos: 1000 }],
    ...over,
  };
}

describe('calcularDevolucao (Q-015, provisório)', () => {
  it('devolve 1 de 2 bandejas: metade do subtotal, no mesmo meio de pagamento', () => {
    const r = calcularDevolucao(entrada());
    expect(r.valorCentavos).toBe(1200);
    expect(r.itens).toEqual([{ itemId: 'i1', quantidadeMilesimos: 1000, valorBrutoCentavos: 1200 }]);
    expect(r.pagamentos).toEqual([{ pagamentoId: 'p1', forma: 'DINHEIRO', valorCentavos: 1200 }]);
  });

  it('desconto da venda é rateado: devolve o proporcional ao total pago', () => {
    const r = calcularDevolucao(
      entrada({ totalVendaCentavos: 2700, pagamentos: [{ pagamentoId: 'p1', forma: 'PIX', valorCentavos: 2700, devolvidoCentavos: 0 }] }),
    );
    expect(r.valorCentavos).toBe(1080); // 1200 × 2700/3000
  });

  it('devolvendo tudo em partes, a soma fecha exatamente com o total da venda (sem sobra de arredondamento)', () => {
    const base = entrada({
      subtotalVendaCentavos: 1000,
      totalVendaCentavos: 999,
      itens: [{ itemId: 'i1', nome: 'Uva', unidade: 'UN', quantidadeMilesimos: 3000, subtotalCentavos: 1000, devolvidoMilesimos: 0 }],
      pagamentos: [
        { pagamentoId: 'p1', forma: 'DINHEIRO', valorCentavos: 500, devolvidoCentavos: 0 },
        { pagamentoId: 'p2', forma: 'FIADO', valorCentavos: 499, devolvidoCentavos: 0 },
      ],
    });
    const a = calcularDevolucao({ ...base, pedido: [{ itemId: 'i1', quantidadeMilesimos: 1000 }] });
    const pagos = new Map(base.pagamentos.map((p) => [p.pagamentoId, 0]));
    for (const p of a.pagamentos) pagos.set(p.pagamentoId, p.valorCentavos);
    const b = calcularDevolucao({
      ...base,
      itens: [{ ...base.itens[0]!, devolvidoMilesimos: 1000 }],
      pagamentos: base.pagamentos.map((p) => ({ ...p, devolvidoCentavos: pagos.get(p.pagamentoId)! })),
      pedido: [{ itemId: 'i1', quantidadeMilesimos: 2000 }],
    });
    expect(a.valorCentavos + b.valorCentavos).toBe(999);
    const somaPorPagamento = (id: string) =>
      [...a.pagamentos, ...b.pagamentos].filter((p) => p.pagamentoId === id).reduce((s, p) => s + p.valorCentavos, 0);
    expect(somaPorPagamento('p1')).toBe(500);
    expect(somaPorPagamento('p2')).toBe(499);
  });

  it('pagamento dividido: rateia pelo que ainda falta devolver de cada forma', () => {
    const r = calcularDevolucao(
      entrada({
        pagamentos: [
          { pagamentoId: 'p1', forma: 'DINHEIRO', valorCentavos: 1000, devolvidoCentavos: 0 },
          { pagamentoId: 'p2', forma: 'FIADO', valorCentavos: 2000, devolvidoCentavos: 0 },
        ],
      }),
    );
    expect(r.valorCentavos).toBe(1200);
    expect(r.pagamentos).toEqual([
      { pagamentoId: 'p1', forma: 'DINHEIRO', valorCentavos: 400 },
      { pagamentoId: 'p2', forma: 'FIADO', valorCentavos: 800 },
    ]);
  });

  it('kg aceita gramas; bandeja só inteiro', () => {
    const r = calcularDevolucao(entrada({ pedido: [{ itemId: 'i2', quantidadeMilesimos: 500 }] }));
    expect(r.valorCentavos).toBe(200);
    expect(() => calcularDevolucao(entrada({ pedido: [{ itemId: 'i1', quantidadeMilesimos: 500 }] }))).toThrow(/inteira/);
  });

  it('não devolve mais do que foi vendido, somando devoluções anteriores', () => {
    expect(() => calcularDevolucao(entrada({ pedido: [{ itemId: 'i1', quantidadeMilesimos: 3000 }] }))).toThrow(/Morango/);
    const itens = entrada().itens.map((i) => (i.itemId === 'i1' ? { ...i, devolvidoMilesimos: 2000 } : i));
    expect(() => calcularDevolucao(entrada({ itens, pedido: [{ itemId: 'i1', quantidadeMilesimos: 1000 }] }))).toThrow(
      /já foi todo devolvido/,
    );
    const itens2 = entrada().itens.map((i) => (i.itemId === 'i2' ? { ...i, devolvidoMilesimos: 1000 } : i));
    expect(() => calcularDevolucao(entrada({ itens: itens2, pedido: [{ itemId: 'i2', quantidadeMilesimos: 1000 }] }))).toThrow(
      /só dá para devolver/,
    );
  });

  it('recusa pedido vazio, item de outra venda, item repetido e quantidade zero', () => {
    expect(() => calcularDevolucao(entrada({ pedido: [] }))).toThrow(/escolha/i);
    expect(() => calcularDevolucao(entrada({ pedido: [{ itemId: 'x', quantidadeMilesimos: 1000 }] }))).toThrow(/não é desta venda/);
    expect(() =>
      calcularDevolucao(
        entrada({
          pedido: [
            { itemId: 'i1', quantidadeMilesimos: 1000 },
            { itemId: 'i1', quantidadeMilesimos: 1000 },
          ],
        }),
      ),
    ).toThrow(/repetido/);
    expect(() => calcularDevolucao(entrada({ pedido: [{ itemId: 'i1', quantidadeMilesimos: 0 }] }))).toThrow();
  });
});
