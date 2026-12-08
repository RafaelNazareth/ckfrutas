import { describe, expect, it } from 'vitest';
import { acaoAjustavel, acoesPermitidas, ACOES, podeComAjustes, validarAjustePermissao, type Acao } from '../src/index.ts';
import { ErroValorInvalido } from '../src/dinheiro.ts';

describe('permissões ajustáveis pela ADMIN (doc 32 item G)', () => {
  it('só as ações ainda pendentes (Q-020) são ajustáveis; as confirmadas pela cliente ficam travadas', () => {
    expect(acaoAjustavel('venda.cancelar')).toBe(true);
    expect(acaoAjustavel('produto.editar')).toBe(false);
    expect(acaoAjustavel('usuario.gerenciar')).toBe(false);
    expect(acaoAjustavel('loja.configurar')).toBe(false);
  });

  it('sem ajustes vale a matriz padrão', () => {
    expect(podeComAjustes({}, 'OPERADOR', 'venda.cancelar')).toBe(false);
    expect(podeComAjustes({}, 'OPERADOR', 'venda.registrar')).toBe(true);
  });

  it('o ajuste liga ou desliga a ação para o perfil', () => {
    const ajustes = { OPERADOR: { 'venda.cancelar': true, 'fiado.receber_pagamento': false } };
    expect(podeComAjustes(ajustes, 'OPERADOR', 'venda.cancelar')).toBe(true);
    expect(podeComAjustes(ajustes, 'OPERADOR', 'fiado.receber_pagamento')).toBe(false);
    expect(podeComAjustes(ajustes, 'CONSULTA', 'venda.cancelar')).toBe(false);
  });

  it('ajuste em ação travada é ignorado (nunca dá produto.editar ao operador)', () => {
    const ajustes = { OPERADOR: { 'produto.editar': true } } as never;
    expect(podeComAjustes(ajustes, 'OPERADOR', 'produto.editar')).toBe(false);
  });

  it('a ADMIN nunca perde nada', () => {
    const ajustes = { ADMIN: { 'venda.cancelar': false } } as never;
    expect(podeComAjustes(ajustes, 'ADMIN', 'venda.cancelar')).toBe(true);
  });

  it('acoesPermitidas lista as ações efetivas do perfil', () => {
    const lista = acoesPermitidas({ CONSULTA: { 'pedido.gerenciar': true } }, 'CONSULTA');
    expect(lista).toContain('pedido.gerenciar');
    expect(lista).toContain('consulta.catalogo');
    expect(lista).not.toContain('venda.registrar');
    expect(acoesPermitidas({}, 'ADMIN').length).toBe(
      (Object.keys(ACOES) as Acao[]).filter((a) => (ACOES[a].perfis as readonly string[]).includes('ADMIN')).length,
    );
  });

  it('validarAjustePermissao recusa ADMIN, ação desconhecida e ação travada', () => {
    expect(() => validarAjustePermissao('ADMIN', 'venda.cancelar')).toThrow(ErroValorInvalido);
    expect(() => validarAjustePermissao('OPERADOR', 'nao.existe')).toThrow(ErroValorInvalido);
    expect(() => validarAjustePermissao('OPERADOR', 'produto.editar')).toThrow(ErroValorInvalido);
    expect(validarAjustePermissao('OPERADOR', 'venda.cancelar')).toBe('venda.cancelar');
  });
});
