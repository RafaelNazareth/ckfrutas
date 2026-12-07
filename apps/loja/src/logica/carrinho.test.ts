import { describe, expect, it } from 'vitest';
import { alterarQuantidade, definirQuantidade, linhasDoCarrinho, passoDe, quantidadeInicial, subtotal, textoQuantidade } from './carrinho.ts';
import type { ProdutoLoja } from './tipos.ts';

function produto(p: Partial<ProdutoLoja>): ProdutoLoja {
  return {
    id: 'x',
    codigoCurto: 1,
    nome: 'X',
    categoria: 'Frutas',
    unidade: 'UN',
    fracionavel: false,
    precoCentavos: 100,
    icone: null,
    fotoUrl: null,
    descricao: null,
    situacao: 'DISPONIVEL',
    ...p,
  };
}
const banana = produto({ id: 'b', nome: 'Banana', unidade: 'KG', fracionavel: true, precoCentavos: 699 });
const abacaxi = produto({ id: 'a', nome: 'Abacaxi', precoCentavos: 899 });
const rucula = produto({ id: 'r', nome: 'Rúcula', situacao: 'ESGOTADO' });

describe('quantidades', () => {
  it('kg anda de meio em meio quilo; o resto de 1 em 1', () => {
    expect(passoDe(banana)).toBe(500);
    expect(passoDe(abacaxi)).toBe(1000);
    expect(quantidadeInicial(banana)).toBe(1000);
    expect(quantidadeInicial(abacaxi)).toBe(1000);
  });
  it('texto amigável', () => {
    expect(textoQuantidade(banana, 1500)).toBe('1,5 kg');
    expect(textoQuantidade(banana, 1000)).toBe('1 kg');
    expect(textoQuantidade(abacaxi, 3000)).toBe('3 un');
  });
});

describe('alterarQuantidade', () => {
  it('inclui, soma e tira do carrinho', () => {
    let c = alterarQuantidade([], abacaxi, +1);
    expect(c).toEqual([{ produtoId: 'a', quantidadeMilesimos: 1000 }]);
    c = alterarQuantidade(c, abacaxi, +1);
    expect(c[0]!.quantidadeMilesimos).toBe(2000);
    c = alterarQuantidade(c, abacaxi, -1);
    c = alterarQuantidade(c, abacaxi, -1);
    expect(c).toEqual([]);
  });
  it('kg começa em 1 kg e desce até 0,5 kg antes de sair', () => {
    let c = alterarQuantidade([], banana, +1);
    expect(c[0]!.quantidadeMilesimos).toBe(1000);
    c = alterarQuantidade(c, banana, -1);
    expect(c[0]!.quantidadeMilesimos).toBe(500);
    expect(alterarQuantidade(c, banana, -1)).toEqual([]);
  });
  it('não inclui produto esgotado', () => {
    expect(alterarQuantidade([], rucula, +1)).toEqual([]);
  });
  it('limita a 50 kg / 50 unidades por item', () => {
    const c = [{ produtoId: 'a', quantidadeMilesimos: 50000 }];
    expect(alterarQuantidade(c, abacaxi, +1)[0]!.quantidadeMilesimos).toBe(50000);
  });
});

describe('linhas e subtotal', () => {
  it('ignora itens que saíram do catálogo ou esgotaram', () => {
    const carrinho = [
      { produtoId: 'b', quantidadeMilesimos: 1500 },
      { produtoId: 'a', quantidadeMilesimos: 2000 },
      { produtoId: 'r', quantidadeMilesimos: 1000 },
      { produtoId: 'sumiu', quantidadeMilesimos: 1000 },
    ];
    const linhas = linhasDoCarrinho(carrinho, [banana, abacaxi, rucula]);
    expect(linhas.map((l) => [l.produto.id, l.totalCentavos])).toEqual([
      ['b', 1049],
      ['a', 1798],
    ]);
    expect(subtotal(linhas)).toBe(2847);
  });
});

describe('definirQuantidade (janela do produto)', () => {
  it('troca a quantidade de uma vez, respeitando passo e máximo', () => {
    expect(definirQuantidade([], banana, 2500)).toEqual([{ produtoId: 'b', quantidadeMilesimos: 2500 }]);
    expect(definirQuantidade([{ produtoId: 'b', quantidadeMilesimos: 1000 }], banana, 1700)).toEqual([{ produtoId: 'b', quantidadeMilesimos: 1500 }]);
    expect(definirQuantidade([], abacaxi, 999_000)).toEqual([{ produtoId: 'a', quantidadeMilesimos: 50_000 }]);
  });
  it('zero tira do carrinho; esgotado não entra', () => {
    expect(definirQuantidade([{ produtoId: 'a', quantidadeMilesimos: 2000 }], abacaxi, 0)).toEqual([]);
    expect(definirQuantidade([], rucula, 1000)).toEqual([]);
  });
});
