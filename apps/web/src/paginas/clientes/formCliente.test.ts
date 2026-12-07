import { describe, expect, it } from 'vitest';
import type { Cliente } from '../../api/tipos.ts';
import { cicloPadrao, corpoCliente, traduzirErroCampo, validarCliente, valoresDoCliente, valoresVazios } from './formCliente.ts';

const cliente: Cliente = {
  id: 'c1',
  nome: 'Mercado Bom Preço',
  tipo: 'ATACADO',
  responsavel: 'João',
  telefone: null,
  documento: null,
  endereco: 'Rua A, 10',
  observacao: null,
  cicloCobranca: 'SEMANAL',
  ativo: true,
  criadoEm: '2026-11-01T12:00:00Z',
};

describe('corpoCliente', () => {
  it('novo: manda só o preenchido, sem espaços', () => {
    const v = { ...valoresVazios(), nome: '  Mercado  ', telefone: ' 11 98888-7777 ' };
    expect(corpoCliente(v)).toEqual({ nome: 'Mercado', tipo: 'ATACADO', cicloCobranca: 'SEMANAL', telefone: '11 98888-7777' });
  });

  it('edição: só o que mudou; apagar vira null', () => {
    const v = { ...valoresDoCliente(cliente), endereco: '', telefone: '1133334444' };
    expect(corpoCliente(v, cliente)).toEqual({ endereco: null, telefone: '1133334444' });
  });

  it('edição sem mudança: corpo vazio', () => {
    expect(corpoCliente(valoresDoCliente(cliente), cliente)).toEqual({});
  });
});

describe('validarCliente', () => {
  it('exige nome e telefone razoável', () => {
    expect(validarCliente(valoresVazios())).toEqual({ nome: 'Informe o nome do cliente' });
    expect(validarCliente({ ...valoresVazios(), nome: 'X', telefone: '123' }).telefone).toBeDefined();
    expect(validarCliente({ ...valoresVazios(), nome: 'X', telefone: '(11) 3333-4444' })).toEqual({});
  });
});

it('ciclo padrão por tipo', () => {
  expect(cicloPadrao('ATACADO')).toBe('SEMANAL');
  expect(cicloPadrao('VAREJO')).toBe('A_VISTA');
});

it('traduz mensagens do zod', () => {
  expect(traduzirErroCampo('nome', 'Too small: expected string to have >=1 characters')).toBe('Informe o nome do cliente');
  expect(traduzirErroCampo('telefone', 'Too big: expected string to have <=30 characters')).toBe('Texto longo demais');
});
