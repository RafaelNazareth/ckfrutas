import { describe, expect, it } from 'vitest';
import { ErroValorInvalido, periodoAnterior, separarAVistaFiado, variacao } from '../src/index.ts';

describe('período anterior (comparação)', () => {
  it('mesmo tamanho, logo antes', () => {
    expect(periodoAnterior({ de: '2026-11-01', ate: '2026-11-30' })).toEqual({ de: '2026-10-02', ate: '2026-10-31' });
    expect(periodoAnterior({ de: '2026-11-12', ate: '2026-11-12' })).toEqual({ de: '2026-11-11', ate: '2026-11-11' });
  });
  it('atravessa a virada do ano', () => {
    expect(periodoAnterior({ de: '2026-01-01', ate: '2026-01-07' })).toEqual({ de: '2025-12-25', ate: '2025-12-31' });
  });
  it('período inválido → ErroValorInvalido', () => {
    expect(() => periodoAnterior({ de: '2026-11-10', ate: '2026-11-01' })).toThrow(ErroValorInvalido);
  });
});

describe('variação entre períodos', () => {
  it('fração de aumento ou queda', () => {
    expect(variacao(15_000, 10_000)).toBe(0.5);
    expect(variacao(5_000, 10_000)).toBe(-0.5);
    expect(variacao(10_000, 10_000)).toBe(0);
  });
  it('sem base de comparação (anterior zero) → null', () => {
    expect(variacao(10_000, 0)).toBeNull();
    expect(variacao(0, 0)).toBeNull();
  });
});

describe('à vista × fiado', () => {
  it('balcão por forma + site (sempre pago) + atacado (sempre anotado)', () => {
    const r = separarAVistaFiado({
      balcao: { DINHEIRO: 1000, PIX: 2000, CARTAO_DEBITO: 0, CARTAO_CREDITO: 500, FIADO: 1500 },
      siteCentavos: 1500,
      atacadoCentavos: 3500,
    });
    expect(r.aVistaCentavos).toBe(5000);
    expect(r.fiadoCentavos).toBe(5000);
    expect(r.fracaoFiado).toBe(0.5);
  });
  it('sem vendas: fração zero', () => {
    const r = separarAVistaFiado({ balcao: { DINHEIRO: 0, PIX: 0, CARTAO_DEBITO: 0, CARTAO_CREDITO: 0, FIADO: 0 }, siteCentavos: 0, atacadoCentavos: 0 });
    expect(r).toEqual({ aVistaCentavos: 0, fiadoCentavos: 0, fracaoFiado: 0 });
  });
});
