import { describe, expect, it } from 'vitest';
import { juntarPedidoGuardado, MAXIMO_PEDIDOS_GUARDADOS, pedidoParaGuardar, repetirPedido, resumoRepeticao, type ItemGuardado } from './repetir.ts';
import type { PedidoGuardado, ProdutoLoja } from './tipos.ts';

const produto = (id: string, nome: string, precoCentavos: number, extra: Partial<ProdutoLoja> = {}): ProdutoLoja => ({
  id,
  codigoCurto: Number(id),
  nome,
  categoria: 'Frutas',
  unidade: 'UN',
  fracionavel: false,
  precoCentavos,
  icone: null,
  fotoUrl: null,
  descricao: null,
  situacao: 'DISPONIVEL',
  ...extra,
});

const item = (produtoId: string, nome: string, quantidadeMilesimos: number, precoUnitarioCentavos: number, unidade: ItemGuardado['unidade'] = 'UN'): ItemGuardado => ({
  produtoId,
  nome,
  unidade,
  quantidadeMilesimos,
  precoUnitarioCentavos,
});

const catalogo = [
  produto('1', 'Banana prata', 749, { unidade: 'KG', fracionavel: true }),
  produto('2', 'Abacaxi', 899),
  produto('3', 'Morango', 900, { situacao: 'ESGOTADO' }),
];

describe('repetirPedido', () => {
  it('põe no carrinho o que está à venda, com o preço ATUAL, e conta o que saiu ou mudou de preço', () => {
    const r = repetirPedido(
      [],
      [item('1', 'Banana prata', 1500, 699, 'KG'), item('2', 'Abacaxi', 2000, 899), item('3', 'Morango', 1000, 900), item('9', 'Pera (saiu do site)', 1000, 500)],
      catalogo,
    );
    expect(r.carrinho).toEqual([
      { produtoId: '1', quantidadeMilesimos: 1500 },
      { produtoId: '2', quantidadeMilesimos: 2000 },
    ]);
    expect(r.adicionados).toEqual(['Banana prata', 'Abacaxi']);
    expect(r.indisponiveis).toEqual(['Morango', 'Pera (saiu do site)']);
    expect(r.precoMudou).toEqual([{ nome: 'Banana prata', antesCentavos: 699, agoraCentavos: 749 }]);
    expect(resumoRepeticao(r)).toBe('2 itens foram para o carrinho (2 saíram, 1 com preço novo)');
  });

  it('não dobra o que já está no carrinho (fica a maior quantidade)', () => {
    const r = repetirPedido([{ produtoId: '2', quantidadeMilesimos: 3000 }], [item('2', 'Abacaxi', 2000, 899)], catalogo);
    expect(r.carrinho).toEqual([{ produtoId: '2', quantidadeMilesimos: 3000 }]);
    expect(resumoRepeticao(r)).toBe('1 item foi para o carrinho');
  });

  it('unidade diferente da do pedido (cadastro mudou) conta como indisponível', () => {
    const r = repetirPedido([], [item('2', 'Abacaxi', 2000, 899, 'KG')], catalogo);
    expect(r.carrinho).toEqual([]);
    expect(resumoRepeticao(r)).toBe('Os itens desse pedido não estão disponíveis agora');
  });
});

describe('pedidos guardados no aparelho', () => {
  it('guarda itens com o preço pago', () => {
    const g = pedidoParaGuardar({
      codigo: 'c1',
      numero: 7,
      criadoEm: '2026-12-01T10:00:00.000Z',
      totalCentavos: 1798,
      itens: [{ produtoId: '2', nome: 'Abacaxi', icone: null, unidade: 'UN', quantidadeMilesimos: 2000, precoUnitarioCentavos: 899, totalCentavos: 1798 }],
    });
    expect(g.itens).toEqual([item('2', 'Abacaxi', 2000, 899)]);
  });

  it('mantém só os mais recentes, sem repetir', () => {
    let lista: PedidoGuardado[] = [];
    for (let i = 0; i < MAXIMO_PEDIDOS_GUARDADOS + 3; i++) lista = juntarPedidoGuardado(lista, { codigo: `c${i}`, numero: i, criadoEm: '', totalCentavos: 0 });
    lista = juntarPedidoGuardado(lista, { codigo: 'c12', numero: 12, criadoEm: '', totalCentavos: 1 });
    expect(lista).toHaveLength(MAXIMO_PEDIDOS_GUARDADOS);
    expect(lista[0]).toMatchObject({ codigo: 'c12', totalCentavos: 1 });
    expect(lista.filter((p) => p.codigo === 'c12')).toHaveLength(1);
  });
});
