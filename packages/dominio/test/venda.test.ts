import { describe, expect, it } from 'vitest';
import {
  CONTAS_RECEBIMENTO,
  ErroValorInvalido,
  FORMAS_PAGAMENTO,
  calcularVenda,
  totalItem,
  validarPagamentos,
  type PagamentoVenda,
} from '../src/index.ts';

const morangoBandeja = { unidade: 'BANDEJA', precoUnitarioCentavos: 1200, quantidadeMilesimos: 2000 } as const;
const laranjaKg = { unidade: 'KG', precoUnitarioCentavos: 799, quantidadeMilesimos: 1350 } as const;

describe('totalItem (preço × quantidade em milésimos)', () => {
  it('unidade inteira', () => {
    expect(totalItem(morangoBandeja)).toBe(2400);
  });

  it('por peso arredonda metade para cima (1,350 kg × R$ 7,99 = R$ 10,79)', () => {
    expect(totalItem(laranjaKg)).toBe(1079);
  });

  it('recusa fração em unidade não fracionável', () => {
    expect(() => totalItem({ ...morangoBandeja, quantidadeMilesimos: 1500 })).toThrow(ErroValorInvalido);
  });

  it('recusa quantidade zero, preço negativo ou não inteiro', () => {
    expect(() => totalItem({ ...laranjaKg, quantidadeMilesimos: 0 })).toThrow(ErroValorInvalido);
    expect(() => totalItem({ ...laranjaKg, precoUnitarioCentavos: -1 })).toThrow(ErroValorInvalido);
    expect(() => totalItem({ ...laranjaKg, precoUnitarioCentavos: 7.99 })).toThrow(ErroValorInvalido);
  });
});

describe('validarPagamentos', () => {
  const pix = (valor: number): PagamentoVenda => ({ forma: 'PIX', valorCentavos: valor });

  it('soma igual ao total: sem troco', () => {
    expect(validarPagamentos(1000, [pix(1000)])).toEqual({ trocoCentavos: 0, fiadoCentavos: 0 });
  });

  it('pagamento misto (dinheiro + cartão)', () => {
    const r = validarPagamentos(5000, [
      { forma: 'DINHEIRO', valorCentavos: 2000 },
      { forma: 'CARTAO_DEBITO', valorCentavos: 3000, contaRecebimento: 'BRADESCO_CIELO' },
    ]);
    expect(r.trocoCentavos).toBe(0);
  });

  it('soma diferente do total é recusada', () => {
    expect(() => validarPagamentos(1000, [pix(999)])).toThrow(/soma dos pagamentos/);
    expect(() => validarPagamentos(1000, [pix(1001)])).toThrow(/soma dos pagamentos/);
  });

  it('troco só em dinheiro: recebido − valor', () => {
    expect(validarPagamentos(1079, [{ forma: 'DINHEIRO', valorCentavos: 1079, recebidoCentavos: 2000 }])).toEqual({
      trocoCentavos: 921,
      fiadoCentavos: 0,
    });
    expect(() =>
      validarPagamentos(1000, [{ forma: 'PIX', valorCentavos: 1000, recebidoCentavos: 2000 } as PagamentoVenda]),
    ).toThrow(/troco/);
  });

  it('recebido menor que o valor é recusado', () => {
    expect(() => validarPagamentos(1000, [{ forma: 'DINHEIRO', valorCentavos: 1000, recebidoCentavos: 500 }])).toThrow(
      ErroValorInvalido,
    );
  });

  it('cartão exige informar a maquininha/conta (PROVISÓRIO Q-018)', () => {
    expect(() => validarPagamentos(1000, [{ forma: 'CARTAO_CREDITO', valorCentavos: 1000 }])).toThrow(/maquininha/);
    expect(() =>
      validarPagamentos(1000, [{ forma: 'CARTAO_CREDITO', valorCentavos: 1000, contaRecebimento: 'NUBANK' as never }]),
    ).toThrow(/maquininha/);
    expect(() =>
      validarPagamentos(1000, [{ forma: 'CARTAO_CREDITO', valorCentavos: 1000, contaRecebimento: 'ITAU_REDE' }]),
    ).not.toThrow();
  });

  it('Pix aceita conta opcional; dinheiro não tem conta', () => {
    expect(() => validarPagamentos(1000, [{ forma: 'PIX', valorCentavos: 1000, contaRecebimento: 'C6' }])).not.toThrow();
    expect(() =>
      validarPagamentos(1000, [{ forma: 'DINHEIRO', valorCentavos: 1000, contaRecebimento: 'C6' }]),
    ).toThrow(ErroValorInvalido);
  });

  it('forma desconhecida, valor zero ou não inteiro são recusados', () => {
    expect(() => validarPagamentos(1000, [{ forma: 'CHEQUE' as never, valorCentavos: 1000 }])).toThrow(ErroValorInvalido);
    expect(() => validarPagamentos(0, [pix(0)])).toThrow(ErroValorInvalido);
    expect(() => validarPagamentos(1000, [pix(999.5), pix(0.5)])).toThrow(ErroValorInvalido);
  });

  it('venda de total zero não precisa de pagamento; venda com total exige', () => {
    expect(validarPagamentos(0, []).trocoCentavos).toBe(0);
    expect(() => validarPagamentos(100, [])).toThrow(ErroValorInvalido);
  });

  it('soma o valor em fiado', () => {
    expect(validarPagamentos(1000, [pix(400), { forma: 'FIADO', valorCentavos: 600 }]).fiadoCentavos).toBe(600);
  });

  it('listas exportadas', () => {
    expect(FORMAS_PAGAMENTO).toContain('CARTAO_DEBITO');
    expect(Object.keys(CONTAS_RECEBIMENTO)).toEqual(
      expect.arrayContaining(['ITAU_REDE', 'BRADESCO_CIELO', 'INFINITEPAY', 'C6']),
    );
  });
});

describe('calcularVenda', () => {
  const base = { podeDarDesconto: false, clienteId: null };

  it('soma os itens e valida os pagamentos', () => {
    const r = calcularVenda({
      ...base,
      itens: [morangoBandeja, laranjaKg],
      pagamentos: [{ forma: 'DINHEIRO', valorCentavos: 3479, recebidoCentavos: 5000 }],
    });
    expect(r).toEqual({
      subtotaisItens: [2400, 1079],
      subtotalCentavos: 3479,
      descontoCentavos: 0,
      totalCentavos: 3479,
      trocoCentavos: 1521,
      fiadoCentavos: 0,
    });
  });

  it('exige ao menos um item', () => {
    expect(() => calcularVenda({ ...base, itens: [], pagamentos: [] })).toThrow(/item/);
  });

  it('desconto só para quem pode (venda.desconto) e nunca maior que o subtotal', () => {
    const venda = {
      itens: [morangoBandeja],
      descontoCentavos: 400,
      pagamentos: [{ forma: 'PIX', valorCentavos: 2000 }] as PagamentoVenda[],
      clienteId: null,
    };
    expect(() => calcularVenda({ ...venda, podeDarDesconto: false })).toThrow(/desconto/);
    expect(calcularVenda({ ...venda, podeDarDesconto: true }).totalCentavos).toBe(2000);
    expect(() =>
      calcularVenda({ ...venda, descontoCentavos: 2401, podeDarDesconto: true, pagamentos: [] }),
    ).toThrow(/desconto/);
    expect(() => calcularVenda({ ...venda, descontoCentavos: -1, podeDarDesconto: true })).toThrow(ErroValorInvalido);
  });

  it('fiado exige cliente identificado (RN-FIA-01)', () => {
    const venda = { ...base, itens: [morangoBandeja], pagamentos: [{ forma: 'FIADO', valorCentavos: 2400 }] as PagamentoVenda[] };
    expect(() => calcularVenda(venda)).toThrow(/cliente/);
    expect(calcularVenda({ ...venda, clienteId: 'c1' }).fiadoCentavos).toBe(2400);
  });
});
