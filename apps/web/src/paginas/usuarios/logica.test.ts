import { describe, expect, it } from 'vitest';
import { erroLogin, erroSenha, mudancasUsuario, permissoesDoPerfil, podeTirarAdmin } from './logica.ts';

describe('permissoesDoPerfil', () => {
  it('ADMIN gerencia usuários e edita preço; OPERADOR não', () => {
    expect(permissoesDoPerfil('ADMIN')).toContain('Criar e desativar logins');
    expect(permissoesDoPerfil('OPERADOR')).toContain('Vender no caixa');
    expect(permissoesDoPerfil('OPERADOR')).not.toContain('Criar, alterar e excluir produtos e preços');
  });
  it('CONSULTA não vende nem lança compra', () => {
    const c = permissoesDoPerfil('CONSULTA');
    expect(c).not.toContain('Vender no caixa');
    expect(c).not.toContain('Lançar compra / entrada');
    expect(c).toContain('Ver produtos e preços');
  });
});

describe('podeTirarAdmin', () => {
  const ana = { id: 'a', perfil: 'ADMIN' as const, ativo: true };
  const bia = { id: 'b', perfil: 'ADMIN' as const, ativo: true };
  const op = { id: 'o', perfil: 'OPERADOR' as const, ativo: true };
  it('não deixa tirar o próprio acesso', () => {
    expect(podeTirarAdmin(ana, 'a', [ana, bia]).pode).toBe(false);
  });
  it('não deixa ficar sem administrador', () => {
    expect(podeTirarAdmin(ana, 'x', [ana, op]).pode).toBe(false);
  });
  it('deixa com outro admin ativo, e sempre para não-admin', () => {
    expect(podeTirarAdmin(bia, 'a', [ana, bia]).pode).toBe(true);
    expect(podeTirarAdmin(op, 'o', [op])).toEqual({ pode: true });
  });
});

describe('validação básica', () => {
  it('login', () => {
    expect(erroLogin('')).toBe('Informe o login');
    expect(erroLogin('jo')).not.toBeNull();
    expect(erroLogin('joão')).not.toBeNull();
    expect(erroLogin(' Maria.Silva ')).toBeNull();
  });
  it('senha', () => {
    expect(erroSenha('1234567')).not.toBeNull();
    expect(erroSenha('12345678')).toBeNull();
  });
});

describe('mudancasUsuario', () => {
  it('manda só o que mudou', () => {
    expect(mudancasUsuario({ nome: 'Zé', perfil: 'OPERADOR' }, { nome: ' Zé ', perfil: 'OPERADOR', senha: '' })).toEqual({});
    expect(mudancasUsuario({ nome: 'Zé', perfil: 'OPERADOR' }, { nome: 'José', perfil: 'CONSULTA', senha: 'novasenha' })).toEqual({
      nome: 'José',
      perfil: 'CONSULTA',
      senha: 'novasenha',
    });
  });
});
