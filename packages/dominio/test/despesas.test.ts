import { describe, expect, it } from 'vitest';
import {
  CATEGORIAS_DESPESA,
  csvResultado,
  ErroValorInvalido,
  FORMAS_PAGAMENTO_DESPESA,
  montarResultado,
  normalizarCategoria,
  validarDataDespesa,
} from '../src/index.ts';

describe('despesas (IF-25)', () => {
  it('lista simples de categorias e formas', () => {
    expect(CATEGORIAS_DESPESA).toEqual(['Aluguel', 'Funcionários', 'Combustível', 'Embalagens', 'Fornecedor', 'Outras']);
    expect(FORMAS_PAGAMENTO_DESPESA).toContain('PIX');
    expect(FORMAS_PAGAMENTO_DESPESA).toContain('BOLETO');
  });

  it('categoria: aproveita a da lista sem diferença de maiúscula/acento; senão, texto livre limpo', () => {
    expect(normalizarCategoria('  aluguel ')).toBe('Aluguel');
    expect(normalizarCategoria('FUNCIONARIOS')).toBe('Funcionários');
    expect(normalizarCategoria('  conta   de luz ')).toBe('Conta de luz');
    expect(() => normalizarCategoria('   ')).toThrow(ErroValorInvalido);
  });

  it('data no futuro é recusada; hoje e passado valem', () => {
    expect(() => validarDataDespesa('2026-12-09', '2026-12-08')).toThrow(ErroValorInvalido);
    expect(() => validarDataDespesa('2026-12-08', '2026-12-08')).not.toThrow();
    expect(() => validarDataDespesa('2026-01-31', '2026-12-08')).not.toThrow();
    expect(() => validarDataDespesa('2026-02-30', '2026-12-08')).toThrow(ErroValorInvalido);
  });
});

describe('resultado do mês', () => {
  const r = montarResultado({
    vendasBrutasCentavos: 100_000,
    devolucoesCentavos: 5_000,
    custoMercadoriasCentavos: 40_000,
    despesasCentavos: 30_000,
  });

  it('vendas − devoluções − custo − despesas', () => {
    expect(r.vendasLiquidasCentavos).toBe(95_000);
    expect(r.lucroBrutoCentavos).toBe(55_000);
    expect(r.resultadoCentavos).toBe(25_000);
    expect(r.margemResultado).toBeCloseTo(25_000 / 95_000);
  });

  it('prejuízo fica negativo; sem vendas, margem null', () => {
    const p = montarResultado({ vendasBrutasCentavos: 0, devolucoesCentavos: 0, custoMercadoriasCentavos: 0, despesasCentavos: 1_000 });
    expect(p.resultadoCentavos).toBe(-1_000);
    expect(p.margemResultado).toBeNull();
  });

  it('CSV com as linhas da conta e as despesas por categoria', () => {
    const csv = csvResultado(r, { de: '2026-11-01', ate: '2026-11-30' }, [
      { categoria: 'Aluguel', valorCentavos: 20_000 },
      { categoria: 'Combustível', valorCentavos: 10_000 },
    ]);
    const linhas = csv.replace('﻿', '').trim().split('\r\n');
    expect(linhas[0]).toBe('Resultado de 01/11/2026 a 30/11/2026;Valor (R$)');
    expect(linhas).toContain('Vendas;1000,00');
    expect(linhas).toContain('(−) Devoluções e cancelamentos;-50,00');
    expect(linhas).toContain('(−) Custo das mercadorias;-400,00');
    expect(linhas).toContain('(−) Despesas;-300,00');
    expect(linhas).toContain('Resultado;250,00');
    expect(linhas).toContain('Aluguel;200,00');
  });
});
