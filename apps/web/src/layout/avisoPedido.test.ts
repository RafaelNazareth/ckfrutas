import { describe, expect, it } from 'vitest';
import { textoNovosPedidos } from './avisoPedido.ts';

describe('textoNovosPedidos (aviso de pedido novo do site)', () => {
  it('primeira leitura nunca avisa (são pedidos que já estavam lá)', () => {
    expect(textoNovosPedidos(null, 3)).toBeNull();
  });
  it('avisa só quando aumenta', () => {
    expect(textoNovosPedidos(2, 3)).toBe('Novo pedido pago no site. 3 para separar.');
    expect(textoNovosPedidos(1, 3)).toBe('2 novos pedidos pagos no site. 3 para separar.');
    expect(textoNovosPedidos(3, 3)).toBeNull();
    expect(textoNovosPedidos(3, 2)).toBeNull();
  });
});
