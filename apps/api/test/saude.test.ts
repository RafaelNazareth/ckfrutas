import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bancoComFalhas, erroPg, novoContexto, type Contexto, type Injetor } from './ajuda.ts';

let ctx: Contexto;
let falhas: Injetor;
beforeAll(async () => {
  ctx = await novoContexto({
    envolverBanco: (b) => {
      const f = bancoComFalhas(b);
      falhas = f.injetor;
      return f.banco;
    },
  });
}, 60_000);
afterAll(async () => {
  await ctx.fechar();
});

describe('GET /api/saude (usada pelo Docker e pelo monitoramento)', () => {
  it('banco respondendo: 200', async () => {
    const r = await ctx.app.inject({ method: 'GET', url: '/api/saude' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true, banco: true });
  });
  it('banco fora do ar: 503, sem detalhes internos', async () => {
    falhas.antes = () => {
      throw erroPg('57P01', 'conexão perdida');
    };
    const r = await ctx.app.inject({ method: 'GET', url: '/api/saude' });
    falhas.limpar();
    expect(r.statusCode).toBe(503);
    expect(r.json()).toEqual({ ok: false, banco: false });
  });
});
