import { afterAll, describe, expect, it } from 'vitest';
import { novoContexto, type Contexto } from './ajuda.ts';

const abertos: Contexto[] = [];
afterAll(async () => {
  delete process.env.CONFIAR_PROXY;
  for (const c of abertos) await c.fechar();
});

async function contexto(confiar: boolean): Promise<Contexto> {
  if (confiar) process.env.CONFIAR_PROXY = 'sim';
  else delete process.env.CONFIAR_PROXY;
  const ctx = await novoContexto();
  abertos.push(ctx);
  return ctx;
}

/** 20 senhas erradas (logins diferentes) vindas de `xff`; depois tenta entrar certo como ketlyn de `outro`. */
async function robo(ctx: Contexto, xff: string, outro: string): Promise<number> {
  for (let i = 0; i < 20; i++) {
    await ctx.app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'x-forwarded-for': xff }, payload: { login: `robo${i}`, senha: 'x' } });
  }
  const r = await ctx.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { 'x-forwarded-for': outro },
    payload: { login: 'ketlyn', senha: 'senha-de-teste-123' },
  });
  return r.statusCode;
}

describe('IP do cliente para o freio de senha', () => {
  it('atrás do Caddy (CONFIAR_PROXY=sim): o robô de um endereço não bloqueia os outros clientes', async () => {
    const ctx = await contexto(true);
    // O começo do X-Forwarded-For pode ser forjado; vale o último endereço, que o Caddy acrescenta.
    expect(await robo(ctx, '9.9.9.9, 200.1.2.3', '9.9.9.9, 200.5.5.5')).toBe(200);
    const r = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'x-forwarded-for': '1.1.1.1, 200.1.2.3' }, payload: { login: 'ketlyn', senha: 'senha-de-teste-123' } });
    expect(r.statusCode).toBe(429);
  }, 60_000);
  it('sem proxy: o cabeçalho é ignorado (forjar X-Forwarded-For não escapa do freio)', async () => {
    const ctx = await contexto(false);
    expect(await robo(ctx, '200.1.2.3', '200.5.5.5')).toBe(429);
  }, 60_000);
});
