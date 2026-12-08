import { describe, expect, it } from 'vitest';
import {
  aplicarFiltro,
  contarAbaixoDoMinimo,
  corpoAjuste,
  custoUnitario,
  errosDaApiParaForm,
  filtrarProdutos,
  formatarDelta,
  instanteDaData,
  itemVazio,
  limparErrosDoItem,
  montarCompra,
  resumoCompra,
  rotuloMovimentacao,
  situacaoSaldo,
  subtotalItem,
  type ItemCompraForm,
  type ProdutoResumo,
} from './logica.ts';

const morango: ProdutoResumo = { id: 'p1', codigoCurto: 12, nome: 'Morango bandeja', unidade: 'BANDEJA', saldoMilesimos: 0, esgotadoManual: false };
const banana: ProdutoResumo = { id: 'p2', codigoCurto: 1, nome: 'Banana prata', unidade: 'KG', saldoMilesimos: 5500, esgotadoManual: false };
const mamao: ProdutoResumo = { id: 'p3', codigoCurto: 120, nome: 'Mamão formosa', unidade: 'KG', saldoMilesimos: -1000, esgotadoManual: true };
const todos = [morango, banana, mamao];

function item(p: Partial<ItemCompraForm>): ItemCompraForm {
  return { ...itemVazio('x'), ...p };
}

describe('filtrarProdutos', () => {
  it('acha por nome sem acento e sem diferenciar maiúscula', () => {
    expect(filtrarProdutos(todos, 'MAMAO').map((p) => p.id)).toEqual(['p3']);
  });
  it('código exato vem antes de código que começa igual', () => {
    expect(filtrarProdutos(todos, '12').map((p) => p.id)).toEqual(['p1', 'p3']);
  });
  it('busca vazia devolve tudo, respeitando o limite', () => {
    expect(filtrarProdutos(todos, '  ', 2)).toHaveLength(2);
  });
});

describe('situação e filtros', () => {
  it('classifica o saldo', () => {
    expect(situacaoSaldo(-1)).toBe('NEGATIVO');
    expect(situacaoSaldo(0)).toBe('ZERADO');
    expect(situacaoSaldo(1)).toBe('OK');
  });
  it('filtra atenção (≤ 0) e esgotados', () => {
    expect(aplicarFiltro(todos, 'ATENCAO').map((p) => p.id)).toEqual(['p1', 'p3']);
    expect(aplicarFiltro(todos, 'ESGOTADOS').map((p) => p.id)).toEqual(['p3']);
    expect(aplicarFiltro(todos, 'TODOS')).toHaveLength(3);
  });

  it('abaixo do mínimo: saldo <= mínimo, o mais longe do mínimo primeiro; sem mínimo fica fora', () => {
    const lista = [
      { id: 'a', saldoMilesimos: 10_000, esgotadoManual: false, estoqueMinimoMilesimos: 5000 },
      { id: 'b', saldoMilesimos: 4000, esgotadoManual: false, estoqueMinimoMilesimos: 5000 },
      { id: 'c', saldoMilesimos: 0, esgotadoManual: false, estoqueMinimoMilesimos: 10_000 },
      { id: 'd', saldoMilesimos: 0, esgotadoManual: false, estoqueMinimoMilesimos: null },
      { id: 'e', saldoMilesimos: 0, esgotadoManual: false },
    ];
    expect(aplicarFiltro(lista, 'MINIMO').map((p) => p.id)).toEqual(['c', 'b']);
    expect(contarAbaixoDoMinimo(lista)).toBe(2);
  });
});

describe('histórico', () => {
  it('dá nome legível a cada tipo', () => {
    expect(rotuloMovimentacao({ tipo: 'ENTRADA', origemTipo: 'COMPRA', deltaMilesimos: 1000 })).toBe('Compra');
    expect(rotuloMovimentacao({ tipo: 'VENDA_BALCAO', origemTipo: null, deltaMilesimos: -1000 })).toBe('Venda no balcão');
    expect(rotuloMovimentacao({ tipo: 'CANCELAMENTO_VENDA', origemTipo: null, deltaMilesimos: 1000 })).toBe('Venda cancelada');
    expect(rotuloMovimentacao({ tipo: 'AJUSTE', origemTipo: 'AJUSTE', deltaMilesimos: 1000 })).toBe('Ajuste para mais');
    expect(rotuloMovimentacao({ tipo: 'AJUSTE', origemTipo: 'AJUSTE', deltaMilesimos: -1000 })).toBe('Ajuste para menos');
    expect(rotuloMovimentacao({ tipo: 'PERDA', origemTipo: 'PERDA', deltaMilesimos: -1000 })).toBe('Perda');
  });
  it('formata a quantidade com sinal', () => {
    expect(formatarDelta(1500, 'KG')).toBe('+1,500 kg');
    expect(formatarDelta(-2000, 'UN')).toBe('−2 un');
  });
});

describe('corpoAjuste', () => {
  it('perda e ajuste para menos tiram; ajuste para mais soma', () => {
    expect(corpoAjuste('p', 'PERDA', 1500, ' estragou ')).toEqual({ produtoId: 'p', tipo: 'PERDA', deltaMilesimos: -1500, motivo: 'estragou' });
    expect(corpoAjuste('p', 'AJUSTE_MENOS', 2000, 'contagem').deltaMilesimos).toBe(-2000);
    expect(corpoAjuste('p', 'AJUSTE_MAIS', 2000, 'contagem')).toMatchObject({ tipo: 'AJUSTE', deltaMilesimos: 2000 });
  });
});

describe('custo e total da compra', () => {
  it('custo por kg × peso', () => {
    const i = item({ produto: banana, quantidadeMilesimos: 2500, custoCentavos: 350 });
    expect(custoUnitario(i)).toBe(350);
    expect(subtotalItem(i)).toBe(875);
  });
  it('custo total: divide pelo peso e arredonda como a API', () => {
    const i = item({ produto: banana, quantidadeMilesimos: 3000, modoCusto: 'TOTAL', custoCentavos: 1000 });
    expect(custoUnitario(i)).toBe(333);
    expect(subtotalItem(i)).toBe(999);
    expect(subtotalItem({ ...i, custoCentavos: 6000 })).toBe(6000);
  });
  it('sem quantidade não dá para saber o custo unitário do total', () => {
    expect(custoUnitario(item({ modoCusto: 'TOTAL', custoCentavos: 1000 }))).toBeNull();
  });
  it('resumo soma subtotais e conta itens sem custo', () => {
    const r = resumoCompra([
      item({ produto: banana, quantidadeMilesimos: 2000, custoCentavos: 300 }),
      item({ produto: morango, quantidadeMilesimos: 10000, modoCusto: 'TOTAL', custoCentavos: 4000 }),
      item({ produto: mamao, quantidadeMilesimos: 1000 }),
      itemVazio('vazio'),
    ]);
    expect(r).toEqual({ totalCentavos: 4600, itensSemCusto: 1, itensPreenchidos: 3 });
  });
});

describe('montarCompra', () => {
  const hoje = '2026-11-05';
  it('monta corpo ignorando linhas vazias e sem mandar data de hoje', () => {
    const r = montarCompra(
      {
        fornecedorId: 'f1',
        data: hoje,
        observacao: '  ceasa ',
        itens: [itemVazio('a'), item({ produto: banana, quantidadeMilesimos: 2000, custoCentavos: 300 }), item({ produto: morango, quantidadeMilesimos: 5000 })],
      },
      hoje,
    );
    expect(r).toEqual({
      ok: true,
      indices: [1, 2],
      corpo: {
        fornecedorId: 'f1',
        observacao: 'ceasa',
        itens: [
          { produtoId: 'p2', quantidadeMilesimos: 2000, custoUnitarioCentavos: 300 },
          { produtoId: 'p1', quantidadeMilesimos: 5000 },
        ],
      },
    });
  });
  it('dia passado vira meio-dia no fuso da loja', () => {
    expect(instanteDaData('2026-11-03', hoje)).toBe('2026-11-03T12:00:00-03:00');
    const r = montarCompra({ fornecedorId: '', data: '2026-11-03', observacao: '', itens: [item({ produto: banana, quantidadeMilesimos: 1000 })] }, hoje);
    expect(r.ok && r.corpo.ocorridoEm).toBe('2026-11-03T12:00:00-03:00');
    expect(r.ok && 'fornecedorId' in r.corpo).toBe(false);
  });
  it('aponta erros por linha', () => {
    const r = montarCompra(
      {
        fornecedorId: '',
        data: '2026-11-06',
        observacao: '',
        itens: [item({ quantidadeMilesimos: 1000 }), item({ produto: banana }), item({ produto: morango, quantidadeMilesimos: 1500 })],
      },
      hoje,
    );
    expect(r).toEqual({
      ok: false,
      erros: {
        data: 'A data não pode ser no futuro',
        'itens.0.produtoId': 'Escolha o produto',
        'itens.1.quantidadeMilesimos': 'Informe a quantidade',
        'itens.2.quantidadeMilesimos': 'Use número inteiro de bandeja',
      },
    });
  });
  it('compra sem nenhum item', () => {
    expect(montarCompra({ fornecedorId: '', data: hoje, observacao: '', itens: [itemVazio('a')] }, hoje)).toEqual({
      ok: false,
      erros: { itens: 'Adicione pelo menos um produto' },
    });
  });
});

describe('errosDaApiParaForm', () => {
  it('traduz índice do corpo para índice do formulário', () => {
    expect(errosDaApiParaForm({ 'itens.1.quantidadeMilesimos': 'x', ocorridoEm: 'futuro', fornecedorId: 'y' }, [0, 3])).toEqual({
      'itens.3.quantidadeMilesimos': 'x',
      data: 'futuro',
      fornecedorId: 'y',
    });
  });
});

describe('limparErrosDoItem', () => {
  const erros = {
    data: 'Informe a data',
    itens: 'Adicione pelo menos um produto',
    'itens.0.produtoId': 'Escolha o produto',
    'itens.0.quantidadeMilesimos': 'Informe a quantidade',
    'itens.1.custoUnitarioCentavos': 'Informe o custo',
  };
  it('trocar o produto limpa produto e quantidade daquele item (e o aviso geral)', () => {
    expect(limparErrosDoItem(erros, 0, { produto: null, quantidadeMilesimos: null })).toEqual({
      data: 'Informe a data',
      'itens.1.custoUnitarioCentavos': 'Informe o custo',
    });
  });
  it('mudar custo ou modo limpa só o custo do item', () => {
    expect(limparErrosDoItem(erros, 1, { modoCusto: 'TOTAL' })['itens.1.custoUnitarioCentavos']).toBeUndefined();
    expect(limparErrosDoItem(erros, 1, { custoCentavos: 100 })['itens.0.produtoId']).toBe('Escolha o produto');
  });
  it('sem erro para limpar devolve o mesmo objeto', () => {
    const vazio = {};
    expect(limparErrosDoItem(vazio, 0, { custoCentavos: 1 })).toBe(vazio);
  });
});
