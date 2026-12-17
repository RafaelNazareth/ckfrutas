import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clienteDeTeste, comToken, novoContexto, type Contexto } from './ajuda.ts';

/** Cupons de desconto do site (doc 32 item K; migração 015). */
let ctx: Contexto;
let codigoCurto = 700;

async function req(token: string | null, method: 'GET' | 'POST', url: string, payload?: unknown) {
  // Pedido do site: cada um de um endereço (freio por endereço tem teste próprio — ver clienteDeTeste).
  const ip = method === 'POST' && url === '/api/loja/pedidos' ? { remoteAddress: clienteDeTeste().ip } : {};
  const r = await ctx.app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as object }), headers: token ? comToken(token) : {}, ...ip });
  return { status: r.statusCode, texto: r.body, corpo: r.body ? (r.json() as any) : null };
}

async function produto(preco = 1000): Promise<string> {
  codigoCurto += 1;
  const r = await req(ctx.tokens.admin, 'POST', '/api/produtos', { codigoCurto, nome: `P${codigoCurto}`, unidade: 'UN', precoCentavos: preco, vendidoOnline: true });
  await req(ctx.tokens.admin, 'POST', '/api/compras', { itens: [{ produtoId: r.corpo.id, quantidadeMilesimos: 50_000 }] });
  return r.corpo.id;
}

const pedido = (produtoId: string, cupom?: string, qtd = 3000) => ({
  idempotencia: randomUUID(),
  cliente: { nome: 'Ana', telefone: clienteDeTeste().telefone },
  entrega: { tipo: 'RETIRADA' },
  pagamento: 'PIX',
  itens: [{ produtoId, quantidadeMilesimos: qtd }],
  ...(cupom ? { cupom } : {}),
});

beforeAll(async () => {
  ctx = await novoContexto();
});
afterAll(async () => ctx.fechar());

describe('cupons', () => {
  it('só ADMIN cria; código normalizado', async () => {
    const dados = { codigo: 'bem-vindo', descricao: 'Primeira compra', tipo: 'PERCENTUAL', valor: 10, pedidoMinimoCentavos: 2000, validoDe: null, validoAte: null, limiteUsos: 2 };
    expect((await req(ctx.tokens.operador, 'POST', '/api/cupons', dados)).status).toBe(403);
    const r = await req(ctx.tokens.admin, 'POST', '/api/cupons', dados);
    expect(r.status, r.texto).toBe(201);
    expect(r.corpo.codigo).toBe('BEMVINDO');
    const dup = await req(ctx.tokens.admin, 'POST', '/api/cupons', dados);
    expect(dup.status).toBe(409);
  });

  it('o site confere o cupom sem login', async () => {
    const ok = await req(null, 'POST', '/api/loja/cupons/validar', { codigo: 'bemvindo', subtotalCentavos: 3000 });
    expect(ok.status, ok.texto).toBe(200);
    expect(ok.corpo).toMatchObject({ codigo: 'BEMVINDO', descontoCentavos: 300 });
    const pouco = await req(null, 'POST', '/api/loja/cupons/validar', { codigo: 'BEMVINDO', subtotalCentavos: 1000 });
    expect(pouco.status).toBe(400);
    const nao = await req(null, 'POST', '/api/loja/cupons/validar', { codigo: 'NAOEXISTE', subtotalCentavos: 3000 });
    expect(nao.status).toBe(400);
    expect(nao.corpo.erro).toMatch(/cupom/i);
  });

  it('o pedido grava o desconto, o Pix cobra o total com desconto e o limite de usos vale', async () => {
    const id = await produto(1000);
    const r = await req(null, 'POST', '/api/loja/pedidos', pedido(id, 'BEMVINDO'));
    expect(r.status, r.texto).toBe(201);
    expect(r.corpo.pedido).toMatchObject({ subtotalCentavos: 3000, descontoCentavos: 300, cupom: 'BEMVINDO', totalCentavos: 2700 });

    expect((await req(null, 'POST', '/api/loja/pedidos', pedido(id, 'BEMVINDO'))).status).toBe(201);
    const terceiro = await req(null, 'POST', '/api/loja/pedidos', pedido(id, 'BEMVINDO'));
    expect(terceiro.status).toBe(400);
    expect(terceiro.corpo.erro).toMatch(/esgot/);
  });

  it('pedido cancelado devolve o uso do cupom', async () => {
    const lista = await req(ctx.tokens.admin, 'GET', '/api/cupons');
    const c = lista.corpo.cupons.find((x: any) => x.codigo === 'BEMVINDO');
    expect(c.usos).toBe(2);
    const [p] = await ctx.banco.query<{ id: string }>("SELECT id FROM pedido_online WHERE cupom_id IS NOT NULL LIMIT 1");
    const cancel = await req(ctx.tokens.admin, 'POST', `/api/pedidos/${p!.id}/status`, { status: 'CANCELADO', motivo: 'cliente desistiu' });
    expect(cancel.status, cancel.texto).toBe(200);
    const id = await produto(1000);
    expect((await req(null, 'POST', '/api/loja/pedidos', pedido(id, 'BEMVINDO'))).status).toBe(201);
  });

  it('desativar impede novos usos', async () => {
    const lista = await req(ctx.tokens.admin, 'GET', '/api/cupons');
    const c = lista.corpo.cupons.find((x: any) => x.codigo === 'BEMVINDO');
    expect((await req(ctx.tokens.admin, 'POST', `/api/cupons/${c.id}/ativo`, { ativo: false })).status).toBe(200);
    const r = await req(null, 'POST', '/api/loja/cupons/validar', { codigo: 'BEMVINDO', subtotalCentavos: 5000 });
    expect(r.status).toBe(400);
  });
});

describe('freio de cupom', () => {
  it('pedido com cupom conta no mesmo freio da conferência (não dá para chutar códigos pelo pedido)', async () => {
    const remoteAddress = '203.0.113.9';
    const pid = await produto();
    for (let i = 0; i < 20; i++) {
      const r = await ctx.app.inject({ method: 'POST', url: '/api/loja/pedidos', remoteAddress, payload: pedido(pid, `CHUTE${i}`) });
      expect(r.statusCode, r.body).toBe(400);
    }
    const barrado = await ctx.app.inject({ method: 'POST', url: '/api/loja/pedidos', remoteAddress, payload: pedido(pid, 'CHUTE99') });
    expect(barrado.statusCode).toBe(429);
    const validar = await ctx.app.inject({ method: 'POST', url: '/api/loja/cupons/validar', remoteAddress, payload: { codigo: 'X', subtotalCentavos: 1000 } });
    expect(validar.statusCode).toBe(429);
    // Pedido sem cupom não é barrado por esse freio.
    const semCupom = await ctx.app.inject({ method: 'POST', url: '/api/loja/pedidos', remoteAddress, payload: pedido(pid) });
    expect(semCupom.statusCode, semCupom.body).toBe(201);
  });
});
