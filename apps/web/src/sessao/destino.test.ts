import { describe, expect, it } from 'vitest';
import { pode } from '@frutas/dominio';
import { destinoAposLogin, entradaDaRetaguarda, paginaInicial } from './destino.ts';

describe('destinoAposLogin', () => {
  it('sessão vencida do mesmo usuário: volta para a tela de antes', () => {
    expect(destinoAposLogin({ de: '/fiado?x=1', usuarioId: 'u1' }, 'u1')).toBe('/fiado?x=1');
  });
  it('outro usuário entrando: vai para o painel', () => {
    expect(destinoAposLogin({ de: '/usuarios', usuarioId: 'u1' }, 'u2')).toBe('/');
  });
  it('sem usuário anterior conhecido (link direto) volta para a tela pedida', () => {
    expect(destinoAposLogin({ de: '/estoque' }, 'u2')).toBe('/estoque');
  });
  it('sem estado (depois de Sair): painel', () => {
    expect(destinoAposLogin(null, 'u1')).toBe('/');
    expect(destinoAposLogin({ de: '/login' }, 'u1')).toBe('/');
    expect(destinoAposLogin({ de: 'https://fora.com' }, 'u1')).toBe('/');
  });
});

describe('tela inicial por perfil', () => {
  it('OPERADOR vai direto ao caixa; ADMIN e CONSULTA ficam no painel', () => {
    expect(paginaInicial('OPERADOR')).toBe('/caixa');
    expect(paginaInicial('ADMIN')).toBe('/');
    expect(paginaInicial('CONSULTA')).toBe('/');
  });
  it('botão Retaguarda: operador vai às vendas do dia (o painel o mandaria de volta ao caixa)', () => {
    expect(entradaDaRetaguarda('OPERADOR')).toBe('/vendas');
    expect(entradaDaRetaguarda('ADMIN')).toBe('/');
  });
  it('OPERADOR pode as telas para onde é mandado (matriz do domínio)', () => {
    expect(pode('OPERADOR', 'venda.registrar')).toBe(true);
    expect(pode('OPERADOR', 'consulta.vendas')).toBe(true);
  });
});
