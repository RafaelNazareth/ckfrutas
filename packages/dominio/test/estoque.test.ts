import { describe, expect, it } from 'vitest';
import {
  TIPOS_MOVIMENTACAO,
  saldoEstoque,
  situacaoNoSite,
  validarMovimentacao,
  type Movimentacao,
  type TipoMovimentacao,
} from '../src/index.ts';

const mov = (tipo: TipoMovimentacao, delta: number, produtoId = 'morango'): Movimentacao => ({ produtoId, tipo, delta });

describe('validarMovimentacao (sinal por tipo, RN-EST-02)', () => {
  it.each(['ENTRADA', 'CANCELAMENTO_VENDA'] as const)('%s só aumenta o estoque', (tipo) => {
    expect(() => validarMovimentacao(mov(tipo, 5000))).not.toThrow();
    expect(() => validarMovimentacao(mov(tipo, -5000))).toThrow();
  });

  it.each(['VENDA_BALCAO', 'VENDA_ATACADO', 'VENDA_ONLINE', 'PERDA'] as const)('%s só diminui o estoque', (tipo) => {
    expect(() => validarMovimentacao(mov(tipo, -1350))).not.toThrow();
    expect(() => validarMovimentacao(mov(tipo, 1350))).toThrow();
  });

  it('AJUSTE aceita + e −', () => {
    expect(() => validarMovimentacao(mov('AJUSTE', 1000))).not.toThrow();
    expect(() => validarMovimentacao(mov('AJUSTE', -1000))).not.toThrow();
  });

  it.each([...TIPOS_MOVIMENTACAO])('%s recusa delta zero, fracionado ou NaN', (tipo) => {
    expect(() => validarMovimentacao(mov(tipo, 0))).toThrow();
    expect(() => validarMovimentacao(mov(tipo, 1.5))).toThrow();
    expect(() => validarMovimentacao(mov(tipo, -1.5))).toThrow();
    expect(() => validarMovimentacao(mov(tipo, Number.NaN))).toThrow();
  });

  // BUG: diferente de fiado.validarLancamento, um tipo desconhecido (ex.: vindo de sincronização
  // de uma versão antiga do caixa) passa sem erro e entra no livro de estoque.
  it('BUG: recusa tipo de movimentação desconhecido', () => {
    expect(() => validarMovimentacao({ produtoId: 'morango', tipo: 'XPTO' as TipoMovimentacao, delta: 1000 })).toThrow();
  });

  // BUG (lacuna): RN-EST-02 (✅) lista "devolução" entre as movimentações do livro de estoque,
  // e doc 10 §10.2 lista DEVOLUCAO; o tipo não existe em TIPOS_MOVIMENTACAO.
  it('BUG: existe tipo de movimentação para devolução (RN-EST-02)', () => {
    expect((TIPOS_MOVIMENTACAO as readonly string[]).includes('DEVOLUCAO')).toBe(true);
  });
});

describe('saldoEstoque (derivado do livro)', () => {
  it('soma os deltas do produto', () => {
    const livro = [
      mov('ENTRADA', 20_000),
      mov('VENDA_BALCAO', -1350),
      mov('VENDA_ONLINE', -2000),
      mov('PERDA', -650),
      mov('CANCELAMENTO_VENDA', 1350),
      mov('AJUSTE', -350),
    ];
    expect(saldoEstoque(livro, 'morango')).toBe(17_000);
  });

  it('ignora outros produtos', () => {
    const livro = [mov('ENTRADA', 10_000), mov('ENTRADA', 99_000, 'laranja'), mov('VENDA_BALCAO', -3000, 'laranja')];
    expect(saldoEstoque(livro, 'morango')).toBe(10_000);
    expect(saldoEstoque(livro, 'laranja')).toBe(96_000);
  });

  it('produto sem movimento → zero', () => {
    expect(saldoEstoque([], 'morango')).toBe(0);
    expect(saldoEstoque([mov('ENTRADA', 1000)], 'abacaxi')).toBe(0);
  });

  it('pode ficar negativo (venda offline sem estoque lançado)', () => {
    expect(saldoEstoque([mov('VENDA_BALCAO', -2000)], 'morango')).toBe(-2000);
  });
});

describe('situacaoNoSite (RN-EST-08, RF-068)', () => {
  const p = { saldo: 10_000, reservado: 2_000, margemSeguranca: 3_000, esgotadoManual: false, vendidoOnline: true };

  it('disponível = saldo − reservado − margem', () => {
    expect(situacaoNoSite(p)).toEqual({ disponivel: 5_000, rotulo: 'DISPONIVEL' });
  });

  it('disponível exatamente zero → ESGOTADO', () => {
    expect(situacaoNoSite({ ...p, saldo: 5_000 })).toEqual({ disponivel: 0, rotulo: 'ESGOTADO' });
  });

  it('um milésimo acima de zero → DISPONIVEL', () => {
    expect(situacaoNoSite({ ...p, saldo: 5_001 })).toEqual({ disponivel: 1, rotulo: 'DISPONIVEL' });
  });

  it('saldo abaixo de reservado + margem → ESGOTADO com disponível 0 (nunca negativo)', () => {
    expect(situacaoNoSite({ ...p, saldo: 4_000 })).toEqual({ disponivel: 0, rotulo: 'ESGOTADO' });
    expect(situacaoNoSite({ ...p, saldo: -3_000 })).toEqual({ disponivel: 0, rotulo: 'ESGOTADO' });
  });

  it('margem cobre o saldo todo → ESGOTADO mesmo com estoque físico', () => {
    expect(situacaoNoSite({ ...p, saldo: 3_000, reservado: 0 })).toEqual({ disponivel: 0, rotulo: 'ESGOTADO' });
  });

  it('marcado esgotado manualmente ("acabou o morango") → ESGOTADO mesmo com saldo', () => {
    expect(situacaoNoSite({ ...p, saldo: 100_000, esgotadoManual: true })).toEqual({ disponivel: 0, rotulo: 'ESGOTADO' });
  });

  it('produto não vendido online → ESGOTADO / disponível 0', () => {
    expect(situacaoNoSite({ ...p, saldo: 100_000, vendidoOnline: false })).toEqual({ disponivel: 0, rotulo: 'ESGOTADO' });
  });

  it('sem margem nem reserva → disponível = saldo', () => {
    expect(situacaoNoSite({ ...p, saldo: 7_500, reservado: 0, margemSeguranca: 0 })).toEqual({
      disponivel: 7_500,
      rotulo: 'DISPONIVEL',
    });
  });
});
