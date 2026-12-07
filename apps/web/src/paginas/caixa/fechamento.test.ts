import { describe, expect, it } from 'vitest';
import { linhasPorConta, linhasPorForma, plural, quantidadeComUnidade, textoQuantidadeVendas, totalPorConta, type TotaisDia } from './fechamento.ts';

const totais: TotaisDia = {
  quantidadeVendas: 4,
  totalCentavos: 10000,
  descontoCentavos: 0,
  trocoCentavos: 300,
  porForma: { DINHEIRO: 2000, PIX: 1000, CARTAO_DEBITO: 3000, CARTAO_CREDITO: 2500, FIADO: 1500 },
  porConta: [
    { forma: 'CARTAO_CREDITO', contaRecebimento: 'ITAU_REDE', valorCentavos: 2500 },
    { forma: 'CARTAO_DEBITO', contaRecebimento: 'ITAU_REDE', valorCentavos: 1000 },
    { forma: 'CARTAO_DEBITO', contaRecebimento: 'C6', valorCentavos: 2000 },
    { forma: 'DINHEIRO', contaRecebimento: null, valorCentavos: 2000 },
    { forma: 'FIADO', contaRecebimento: null, valorCentavos: 1500 },
    { forma: 'PIX', contaRecebimento: null, valorCentavos: 1000 },
  ],
  canceladas: { quantidade: 0, totalCentavos: 0 },
};

describe('fechamento do caixa', () => {
  it('todas as formas, na ordem do domínio', () => {
    expect(linhasPorForma(totais).map((l) => [l.rotulo, l.valorCentavos])).toEqual([
      ['Dinheiro', 2000],
      ['Pix', 1000],
      ['Débito', 3000],
      ['Crédito', 2500],
      ['Fiado', 1500],
    ]);
  });
  it('por maquininha: só cartão/pix, com Pix sem conta indicado', () => {
    expect(linhasPorConta(totais).map((l) => l.rotulo)).toEqual([
      'Crédito · Itaú (maquininha Rede)',
      'Débito · C6 Bank',
      'Débito · Itaú (maquininha Rede)',
      'Pix · sem conta informada',
    ]);
  });
  it('total que cai em cada conta', () => {
    expect(totalPorConta(totais).map((l) => [l.rotulo, l.valorCentavos])).toEqual([
      ['C6 Bank', 2000],
      ['Itaú (maquininha Rede)', 3500],
    ]);
  });
  it('contagem da lista separa válidas e canceladas, com plural certo', () => {
    const v = (status: string) => ({ status });
    expect(textoQuantidadeVendas([v('CONCLUIDA'), v('CONCLUIDA'), v('CANCELADA')])).toBe('2 vendas válidas · 1 cancelada');
    expect(textoQuantidadeVendas([v('CONCLUIDA'), v('CANCELADA'), v('CANCELADA')])).toBe('1 venda válida · 2 canceladas');
    expect(textoQuantidadeVendas([v('CONCLUIDA')])).toBe('1 venda');
    expect(textoQuantidadeVendas([])).toBe('0 vendas');
    expect(plural(1, 'cancelada')).toBe('1 cancelada');
    expect(plural(3, 'cancelada')).toBe('3 canceladas');
  });
  it('quantidade: plural quando a unidade é palavra inteira', () => {
    expect(quantidadeComUnidade(21000, 'COPO')).toBe('21 copos');
    expect(quantidadeComUnidade(1000, 'COPO')).toBe('1 copo');
    expect(quantidadeComUnidade(3000, 'UN')).toBe('3 un');
    expect(quantidadeComUnidade(1350, 'KG')).toMatch(/kg$/);
    expect(quantidadeComUnidade(2000, undefined)).not.toMatch(/s$/);
  });
});
