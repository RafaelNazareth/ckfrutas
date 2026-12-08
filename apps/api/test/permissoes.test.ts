import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comToken, novoContexto, type Contexto } from './ajuda.ts';

/** Permissões ajustáveis pela ADMIN (doc 32 item G; migração 014). */
let ctx: Contexto;

async function req(token: string | null, method: 'GET' | 'PUT' | 'POST', url: string, payload?: unknown) {
  const r = await ctx.app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as object }), headers: token ? comToken(token) : {} });
  return { status: r.statusCode, texto: r.body, corpo: r.body ? (r.json() as any) : null };
}

beforeAll(async () => {
  ctx = await novoContexto();
});
afterAll(async () => ctx.fechar());

describe('permissões ajustáveis', () => {
  it('só ADMIN vê e muda a matriz', async () => {
    expect((await req(ctx.tokens.operador, 'GET', '/api/permissoes')).status).toBe(403);
    const r = await req(ctx.tokens.admin, 'GET', '/api/permissoes');
    expect(r.status, r.texto).toBe(200);
    const cancelar = r.corpo.acoes.find((a: any) => a.acao === 'venda.cancelar');
    expect(cancelar).toMatchObject({ ajustavel: true, efetivo: { ADMIN: true, OPERADOR: false, CONSULTA: false } });
    const produto = r.corpo.acoes.find((a: any) => a.acao === 'produto.editar');
    expect(produto.ajustavel).toBe(false);
  });

  it('ligar uma ação para o operador vale na hora na API e aparece no /auth/eu', async () => {
    // Antes: operador não cancela venda.
    const eu1 = await req(ctx.tokens.operador, 'GET', '/api/auth/eu');
    expect(eu1.corpo.usuario.permissoes).not.toContain('venda.cancelar');
    expect(eu1.corpo.usuario.permissoes).toContain('venda.registrar');

    const r = await req(ctx.tokens.admin, 'PUT', '/api/permissoes', { perfil: 'OPERADOR', acao: 'venda.cancelar', permitido: true });
    expect(r.status, r.texto).toBe(200);
    const eu2 = await req(ctx.tokens.operador, 'GET', '/api/auth/eu');
    expect(eu2.corpo.usuario.permissoes).toContain('venda.cancelar');

    // Desligar o que o operador tinha: receber pagamento de fiado.
    expect((await req(ctx.tokens.admin, 'PUT', '/api/permissoes', { perfil: 'OPERADOR', acao: 'cliente.editar', permitido: false })).status).toBe(200);
    const bloqueado = await req(ctx.tokens.operador, 'POST', '/api/clientes', { nome: 'Mercadinho', tipo: 'ATACADO' });
    expect(bloqueado.status).toBe(403);
  });

  it('recusa ajustar ADMIN ou ação travada', async () => {
    expect((await req(ctx.tokens.admin, 'PUT', '/api/permissoes', { perfil: 'ADMIN', acao: 'venda.cancelar', permitido: false })).status).toBe(400);
    expect((await req(ctx.tokens.admin, 'PUT', '/api/permissoes', { perfil: 'OPERADOR', acao: 'produto.editar', permitido: true })).status).toBe(400);
  });

  it('voltar ao padrão apaga o ajuste', async () => {
    const r = await req(ctx.tokens.admin, 'PUT', '/api/permissoes', { perfil: 'OPERADOR', acao: 'venda.cancelar', permitido: null });
    expect(r.status, r.texto).toBe(200);
    const eu = await req(ctx.tokens.operador, 'GET', '/api/auth/eu');
    expect(eu.corpo.usuario.permissoes).not.toContain('venda.cancelar');
  });

  it('o login já devolve as permissões efetivas', async () => {
    const r = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { login: 'juridico', senha: 'senha-de-teste-123' } });
    expect((r.json() as any).usuario.permissoes).toContain('consulta.relatorios');
  });
});
