import { describe, expect, it } from 'vitest';
import { acaoDoF4, buscarClientesFiado, MAX_CLIENTES_F4 } from './clienteFiado.ts';
import type { ClienteCaixa } from './tipos.ts';

const clientes: ClienteCaixa[] = [
  { id: '1', nome: 'Dona Cida', tipo: 'VAREJO' },
  { id: '2', nome: 'Pizzaria Bella Napoli', tipo: 'ATACADO' },
  { id: '3', nome: 'Padaria Pão Quente', tipo: 'ATACADO' },
];

describe('acaoDoF4', () => {
  it('abre quando há itens, nada pendente e lista de clientes', () => {
    expect(acaoDoF4({ qtdItens: 2, aguardandoPeso: null, clientes })).toEqual({ tipo: 'ABRIR' });
  });
  it('sem lista de clientes: fiado indisponível', () => {
    expect(acaoDoF4({ qtdItens: 2, aguardandoPeso: null, clientes: null })).toEqual({ tipo: 'ERRO', texto: 'Fiado indisponível neste caixa' });
    expect(acaoDoF4({ qtdItens: 2, aguardandoPeso: null, clientes: [] }).tipo).toBe('ERRO');
  });
  it('venda vazia ou peso pendente: pede para resolver antes', () => {
    expect(acaoDoF4({ qtdItens: 0, aguardandoPeso: null, clientes })).toEqual({ tipo: 'ERRO', texto: 'Inclua pelo menos um item antes do fiado' });
    expect(acaoDoF4({ qtdItens: 1, aguardandoPeso: 'Banana prata', clientes })).toEqual({
      tipo: 'ERRO',
      texto: 'Informe o peso de Banana prata ou aperte Esc',
    });
  });
});

describe('buscarClientesFiado', () => {
  it('ignora acento e limita a lista', () => {
    expect(buscarClientesFiado(clientes, 'pao').map((c) => c.id)).toEqual(['3']);
    const muitos = Array.from({ length: 20 }, (_, i) => ({ id: String(i), nome: `Cliente ${i}`, tipo: 'VAREJO' as const }));
    expect(buscarClientesFiado(muitos, '')).toHaveLength(MAX_CLIENTES_F4);
  });
  it('sem termo, atacado vem primeiro', () => {
    expect(buscarClientesFiado(clientes, '')[0]!.tipo).toBe('ATACADO');
  });
});
