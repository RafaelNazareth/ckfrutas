import { describe, expect, it } from 'vitest';
import { lerRota } from './rota.ts';

describe('lerRota', () => {
  it('rotas existentes continuam iguais', () => {
    expect(lerRota('')).toEqual({ nome: 'inicio' });
    expect(lerRota('#/finalizar')).toEqual({ nome: 'finalizar' });
    expect(lerRota('#/pedido/abc')).toEqual({ nome: 'pedido', codigo: 'abc' });
    expect(lerRota('#/carrinho')).toEqual({ nome: 'inicio' });
  });
  it('categoria por endereço amigável', () => {
    expect(lerRota('#/c/ovos-e-outros')).toEqual({ nome: 'categoria', slug: 'ovos-e-outros' });
    expect(lerRota('#/c')).toEqual({ nome: 'inicio' });
  });
  it('busca com termo codificado', () => {
    expect(lerRota('#/busca/ma%C3%A7%C3%A3%20gala')).toEqual({ nome: 'busca', termo: 'maçã gala' });
    expect(lerRota('#/busca/')).toEqual({ nome: 'inicio' });
  });
});
