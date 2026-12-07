import { describe, expect, it } from 'vitest';
import { estadoDaConsulta } from './useConsulta.ts';

describe('useConsulta: só dados do caminho atual', () => {
  it('caminho mudou: não devolve os dados do anterior e fica carregando', () => {
    const r = estadoDaConsulta('/api/vendas?data=2026-11-07', { caminho: '/api/vendas?data=2026-11-08', dados: [1] }, null);
    expect(r).toEqual({ dados: undefined, erro: null, carregando: true });
  });
  it('recarregando o mesmo caminho: mantém os dados enquanto busca', () => {
    expect(estadoDaConsulta('/a', { caminho: '/a', dados: [1] }, '/a')).toEqual({ dados: [1], erro: null, carregando: true });
  });
  it('resposta do caminho atual', () => {
    expect(estadoDaConsulta('/a', { caminho: '/a', dados: [1] }, null)).toEqual({ dados: [1], erro: null, carregando: false });
    expect(estadoDaConsulta('/a', { caminho: '/a', erro: 'Falhou' }, null)).toEqual({ dados: undefined, erro: 'Falhou', carregando: false });
  });
  it('caminho null: nada, sem carregar', () => {
    expect(estadoDaConsulta(null, { caminho: '/a', dados: [1] }, null)).toEqual({ dados: undefined, erro: null, carregando: false });
  });
});
