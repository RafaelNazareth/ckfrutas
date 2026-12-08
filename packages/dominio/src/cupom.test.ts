import { describe, expect, it } from 'vitest';
import { aplicarCupom, normalizarCodigoCupom, validarNovoCupom, type CupomRegra } from './cupom.ts';
import { ErroValorInvalido } from './dinheiro.ts';

const base: CupomRegra = {
  codigo: 'BEMVINDO',
  tipo: 'PERCENTUAL',
  valor: 10,
  pedidoMinimoCentavos: 0,
  validoDe: null,
  validoAte: null,
  limiteUsos: null,
  ativo: true,
};

describe('cupom de desconto (doc 32 item K)', () => {
  it('normaliza o código', () => {
    expect(normalizarCodigoCupom(' bem-vindo 10 ')).toBe('BEMVINDO10');
  });

  it('percentual arredonda para baixo em centavos', () => {
    expect(aplicarCupom(base, { subtotalCentavos: 1999, hoje: '2026-12-08', usos: 0 })).toBe(199);
  });

  it('valor fixo nunca passa do subtotal', () => {
    const c = { ...base, tipo: 'VALOR' as const, valor: 1500 };
    expect(aplicarCupom(c, { subtotalCentavos: 4000, hoje: '2026-12-08', usos: 0 })).toBe(1500);
    expect(aplicarCupom(c, { subtotalCentavos: 1000, hoje: '2026-12-08', usos: 0 })).toBe(1000);
  });

  it('recusa inativo, fora da validade, sem atingir o mínimo e esgotado', () => {
    const t = (c: Partial<CupomRegra>, sub = 5000, usos = 0) => () =>
      aplicarCupom({ ...base, ...c }, { subtotalCentavos: sub, hoje: '2026-12-08', usos });
    expect(t({ ativo: false })).toThrow(/não vale/);
    expect(t({ validoDe: '2026-12-09' })).toThrow(/ainda não começou/);
    expect(t({ validoAte: '2026-12-07' })).toThrow(/venceu/);
    expect(t({ pedidoMinimoCentavos: 6000 })).toThrow(/mínimo/);
    expect(t({ limiteUsos: 3 }, 5000, 3)).toThrow(/esgot/);
    expect(t({ validoAte: '2026-12-08' })).not.toThrow();
  });

  it('valida o cadastro', () => {
    expect(() => validarNovoCupom({ ...base, valor: 95 })).toThrow(ErroValorInvalido);
    expect(() => validarNovoCupom({ ...base, codigo: 'AB' })).toThrow(ErroValorInvalido);
    expect(() => validarNovoCupom({ ...base, validoDe: '2026-12-10', validoAte: '2026-12-01' })).toThrow(ErroValorInvalido);
    expect(validarNovoCupom({ ...base, codigo: 'natal-26' }).codigo).toBe('NATAL26');
  });
});
