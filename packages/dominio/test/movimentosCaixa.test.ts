import { describe, expect, it } from 'vitest';
import {
  ACOES,
  ErroValorInvalido,
  MAX_MOTIVO_MOVIMENTO_CAIXA,
  calcularGaveta,
  conferirSangria,
  dinheiroDasVendas,
  diferencaGaveta,
  pode,
  validarFundoTroco,
  validarMovimentoCaixa,
} from '../src/index.ts';

describe('dinheiroDasVendas (dinheiro que ficou na gaveta)', () => {
  it('soma só os pagamentos em DINHEIRO (valor aplicado à venda, já sem o troco)', () => {
    expect(
      dinheiroDasVendas([
        { forma: 'DINHEIRO', valorCentavos: 2400 },
        { forma: 'PIX', valorCentavos: 1000 },
        { forma: 'DINHEIRO', valorCentavos: 550 },
        { forma: 'FIADO', valorCentavos: 9999 },
        { forma: 'CARTAO_DEBITO', valorCentavos: 300 },
      ]),
    ).toBe(2950);
  });
  it('sem vendas = 0', () => {
    expect(dinheiroDasVendas([])).toBe(0);
  });
});

describe('calcularGaveta (dinheiro esperado na gaveta)', () => {
  it('fundo + vendas em dinheiro + suprimentos − sangrias', () => {
    const r = calcularGaveta({
      fundoCentavos: 10000,
      vendasDinheiroCentavos: 25000,
      movimentos: [
        { tipo: 'SUPRIMENTO', valorCentavos: 5000 },
        { tipo: 'SANGRIA', valorCentavos: 20000 },
        { tipo: 'SANGRIA', valorCentavos: 1000 },
      ],
    });
    expect(r).toEqual({
      fundoCentavos: 10000,
      vendasDinheiroCentavos: 25000,
      recebimentosFiadoDinheiroCentavos: 0,
      suprimentosCentavos: 5000,
      sangriasCentavos: 21000,
      devolucoesDinheiroCentavos: 0,
      esperadoCentavos: 19000,
    });
  });

  it('devolução em dinheiro (Q-015) sai da gaveta', () => {
    const r = calcularGaveta({ fundoCentavos: 5000, vendasDinheiroCentavos: 3000, devolucoesDinheiroCentavos: 1200, movimentos: [] });
    expect(r.devolucoesDinheiroCentavos).toBe(1200);
    expect(r.esperadoCentavos).toBe(6800);
  });

  it('recebimento de fiado em dinheiro entra quando informado', () => {
    const r = calcularGaveta({ fundoCentavos: 0, vendasDinheiroCentavos: 0, recebimentosFiadoDinheiroCentavos: 3000, movimentos: [] });
    expect(r.esperadoCentavos).toBe(3000);
    expect(r.recebimentosFiadoDinheiroCentavos).toBe(3000);
  });

  it('sem nada = 0', () => {
    expect(calcularGaveta({ fundoCentavos: 0, vendasDinheiroCentavos: 0, movimentos: [] }).esperadoCentavos).toBe(0);
  });

  it('recusa valores não inteiros ou negativos', () => {
    expect(() => calcularGaveta({ fundoCentavos: -1, vendasDinheiroCentavos: 0, movimentos: [] })).toThrow(ErroValorInvalido);
    expect(() => calcularGaveta({ fundoCentavos: 1.5, vendasDinheiroCentavos: 0, movimentos: [] })).toThrow(ErroValorInvalido);
    expect(() =>
      calcularGaveta({ fundoCentavos: 0, vendasDinheiroCentavos: 0, movimentos: [{ tipo: 'SANGRIA', valorCentavos: 0 }] }),
    ).toThrow(ErroValorInvalido);
  });
});

describe('diferencaGaveta (contado − esperado)', () => {
  it('confere', () => {
    expect(diferencaGaveta(19000, 19000)).toEqual({ diferencaCentavos: 0, situacao: 'CONFERE' });
  });
  it('sobra', () => {
    expect(diferencaGaveta(19500, 19000)).toEqual({ diferencaCentavos: 500, situacao: 'SOBRA' });
  });
  it('falta', () => {
    expect(diferencaGaveta(18000, 19000)).toEqual({ diferencaCentavos: -1000, situacao: 'FALTA' });
  });
  it('contado negativo é inválido', () => {
    expect(() => diferencaGaveta(-1, 0)).toThrow(ErroValorInvalido);
  });
});

describe('validarFundoTroco', () => {
  it('aceita zero e positivo', () => {
    expect(validarFundoTroco(0)).toBe(0);
    expect(validarFundoTroco(15000)).toBe(15000);
  });
  it('recusa negativo e fração', () => {
    expect(() => validarFundoTroco(-100)).toThrow(ErroValorInvalido);
    expect(() => validarFundoTroco(10.5)).toThrow(ErroValorInvalido);
  });
});

describe('validarMovimentoCaixa', () => {
  it('valor precisa ser maior que zero', () => {
    expect(() => validarMovimentoCaixa({ tipo: 'SANGRIA', valorCentavos: 0 })).toThrow(ErroValorInvalido);
    expect(() => validarMovimentoCaixa({ tipo: 'SUPRIMENTO', valorCentavos: -5 })).toThrow(ErroValorInvalido);
  });
  it('tipo desconhecido é recusado', () => {
    expect(() => validarMovimentoCaixa({ tipo: 'SAQUE' as never, valorCentavos: 100 })).toThrow(ErroValorInvalido);
  });
  it('motivo é opcional, aparado; vazio vira null', () => {
    expect(validarMovimentoCaixa({ tipo: 'SANGRIA', valorCentavos: 100, motivo: '  depósito no banco ' })).toEqual({
      tipo: 'SANGRIA',
      valorCentavos: 100,
      motivo: 'depósito no banco',
    });
    expect(validarMovimentoCaixa({ tipo: 'SUPRIMENTO', valorCentavos: 100, motivo: '   ' }).motivo).toBeNull();
    expect(validarMovimentoCaixa({ tipo: 'SUPRIMENTO', valorCentavos: 100 }).motivo).toBeNull();
  });
  it('motivo longo demais é recusado', () => {
    expect(() =>
      validarMovimentoCaixa({ tipo: 'SANGRIA', valorCentavos: 100, motivo: 'x'.repeat(MAX_MOTIVO_MOVIMENTO_CAIXA + 1) }),
    ).toThrow(ErroValorInvalido);
  });
});

describe('conferirSangria (não tirar mais do que tem)', () => {
  it('aceita até o esperado', () => {
    expect(() => conferirSangria(19000, 19000)).not.toThrow();
  });
  it('recusa acima do esperado com mensagem clara', () => {
    expect(() => conferirSangria(19001, 19000)).toThrow(/maior que o dinheiro esperado na gaveta/);
  });
});

describe('permissões dos movimentos de caixa (PROVISÓRIO: doc 19 item 4)', () => {
  it('ADMIN e OPERADOR movimentam e fecham; CONSULTA não', () => {
    for (const acao of ['caixa.movimentar', 'caixa.fechar'] as const) {
      expect(pode('ADMIN', acao)).toBe(true);
      expect(pode('OPERADOR', acao)).toBe(true);
      expect(pode('CONSULTA', acao)).toBe(false);
      expect(ACOES[acao].pendente).toBe(true);
    }
  });
});
