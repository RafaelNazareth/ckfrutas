import { describe, expect, it } from 'vitest';
import { apoioDoPreco } from './preco.ts';

describe('apoioDoPreco (linha "sai por" do cartão)', () => {
  it('item por peso: mostra quanto custa ½ kg, com a conta do caixa', () => {
    expect(apoioDoPreco({ unidade: 'KG', fracionavel: true, precoCentavos: 999 })).toBe('½ kg sai por R$ 5,00');
    expect(apoioDoPreco({ unidade: 'KG', fracionavel: true, precoCentavos: 598 })).toBe('½ kg sai por R$ 2,99');
  });
  it('item por unidade, bandeja ou dúzia: sem linha de apoio', () => {
    expect(apoioDoPreco({ unidade: 'UN', fracionavel: false, precoCentavos: 899 })).toBeNull();
  });
});
