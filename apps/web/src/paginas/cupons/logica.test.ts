import { describe, expect, it } from 'vitest';
import { resumoCupom, type Cupom } from './logica.ts';

const c: Cupom = {
  id: '1', codigo: 'NATAL', descricao: null, tipo: 'PERCENTUAL', valor: 10, pedidoMinimoCentavos: 2000,
  validoDe: null, validoAte: '2026-12-31', limiteUsos: 50, ativo: true, usos: 3, descontoDadoCentavos: 0,
};

describe('resumoCupom', () => {
  it('descreve o cupom numa linha', () => {
    expect(resumoCupom(c)).toBe('10% de desconto · pedidos a partir de R$ 20,00 · até 31/12/2026 · 3 de 50 usos');
    expect(resumoCupom({ ...c, tipo: 'VALOR', valor: 500, pedidoMinimoCentavos: 0, validoAte: null, limiteUsos: null, usos: 1 })).toBe(
      'R$ 5,00 de desconto · 1 uso',
    );
  });
});
