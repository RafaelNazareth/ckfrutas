import { describe, expect, it } from 'vitest';
import { csvMargem, custoEstimado, custoMedioPonderado, montarMargem, type ProdutoRelatorio } from '../src/index.ts';

describe('custo médio ponderado das entradas (PROVISÓRIO, Q-032)', () => {
  it('pondera pela quantidade comprada', () => {
    // 10 kg a R$ 3,00 + 30 kg a R$ 5,00 = R$ 180,00 / 40 kg = R$ 4,50/kg
    expect(
      custoMedioPonderado([
        { quantidadeMilesimos: 10_000, custoUnitarioCentavos: 300 },
        { quantidadeMilesimos: 30_000, custoUnitarioCentavos: 500 },
      ]),
    ).toBe(450);
  });
  it('arredonda ao centavo (metade para cima)', () => {
    // (1×100 + 1×101) / 2 = 100,5 → 101
    expect(
      custoMedioPonderado([
        { quantidadeMilesimos: 1000, custoUnitarioCentavos: 100 },
        { quantidadeMilesimos: 1000, custoUnitarioCentavos: 101 },
      ]),
    ).toBe(101);
  });
  it('sem entradas com custo → null ("sem custo")', () => {
    expect(custoMedioPonderado([])).toBeNull();
  });
  it('custo zero é custo informado (ex.: mercadoria ganha)', () => {
    expect(custoMedioPonderado([{ quantidadeMilesimos: 5000, custoUnitarioCentavos: 0 }])).toBe(0);
  });
});

describe('custo estimado de uma quantidade', () => {
  it('custo por kg × milésimos, arredondado', () => {
    expect(custoEstimado(450, 1350)).toBe(608); // 6,075 → 6,08
    expect(custoEstimado(1000, 3000)).toBe(3000);
  });
});

function produto(id: string, nome: string, unidade: string, q: number, v: number): ProdutoRelatorio {
  return {
    produtoId: id,
    codigo: null,
    nome,
    unidade,
    quantidadeMilesimos: q,
    valorCentavos: v,
    porCanal: {
      BALCAO: { quantidadeMilesimos: q, valorCentavos: v },
      ATACADO: { quantidadeMilesimos: 0, valorCentavos: 0 },
      SITE: { quantidadeMilesimos: 0, valorCentavos: 0 },
    },
  };
}

describe('margem por produto', () => {
  const lista = [
    produto('a', 'Laranja', 'KG', 10_000, 7990), // custo 4,50/kg → 45,00; lucro 34,90
    produto('b', 'Morango', 'BANDEJA', 5000, 6000), // sem custo
    produto('c', 'Banana', 'KG', 2000, 1000), // custo 6,00/kg → 12,00; prejuízo 2,00
  ];
  const custos = new Map([
    ['a', 450],
    ['c', 600],
  ]);
  const r = montarMargem(lista, custos);

  it('linha com custo: custo estimado, lucro bruto e margem', () => {
    const a = r.produtos.find((p) => p.produtoId === 'a')!;
    expect(a.custoMedioUnitarioCentavos).toBe(450);
    expect(a.custoEstimadoCentavos).toBe(4500);
    expect(a.lucroBrutoCentavos).toBe(3490);
    expect(a.margem).toBeCloseTo(3490 / 7990);
  });
  it('linha sem custo fica marcada e com nulos', () => {
    const b = r.produtos.find((p) => p.produtoId === 'b')!;
    expect(b.semCusto).toBe(true);
    expect(b.custoEstimadoCentavos).toBeNull();
    expect(b.lucroBrutoCentavos).toBeNull();
    expect(b.margem).toBeNull();
  });
  it('prejuízo aparece negativo', () => {
    const c = r.produtos.find((p) => p.produtoId === 'c')!;
    expect(c.lucroBrutoCentavos).toBe(-200);
  });
  it('totais: só produtos com custo entram na margem', () => {
    expect(r.totais.receitaCentavos).toBe(7990 + 6000 + 1000);
    expect(r.totais.receitaComCustoCentavos).toBe(8990);
    expect(r.totais.custoEstimadoCentavos).toBe(5700);
    expect(r.totais.lucroBrutoCentavos).toBe(3290);
    expect(r.totais.margem).toBeCloseTo(3290 / 8990);
    expect(r.totais.produtosSemCusto).toBe(1);
    expect(r.totais.receitaSemCustoCentavos).toBe(6000);
  });
  it('ordem: maior lucro primeiro, sem custo no fim', () => {
    expect(r.produtos.map((p) => p.produtoId)).toEqual(['a', 'c', 'b']);
  });
  it('sem nada com custo: margem total null', () => {
    expect(montarMargem(lista, new Map()).totais.margem).toBeNull();
  });
});

describe('CSV da margem', () => {
  it('cabeçalho, "sem custo" e linha de total', () => {
    const csv = csvMargem(montarMargem([produto('a', 'Laranja', 'KG', 10_000, 7990), produto('b', 'Morango', 'BANDEJA', 5000, 6000)], new Map([['a', 450]])));
    const linhas = csv.replace('﻿', '').trim().split('\r\n');
    expect(linhas[0]).toBe('Código;Produto;Unidade;Qtd. vendida;Receita (R$);Custo médio (R$);Custo estimado (R$);Lucro bruto (R$);Margem (%)');
    expect(linhas[1]).toBe(';Laranja;kg;10,000;79,90;4,50;45,00;34,90;43,7');
    expect(linhas[2]).toBe(';Morango;bdj;5;60,00;sem custo;;;');
    expect(linhas.at(-1)).toBe(';Total (só com custo);;;79,90;;45,00;34,90;43,7');
  });
});
