import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataLocal } from '@frutas/dominio';
import { comToken, novoContexto, type Contexto } from './ajuda.ts';

/**
 * Devolução parcial no balcão (Q-015, PROVISÓRIO) e estoque mínimo / lista de reposição.
 * Vendas sempre com data no passado; a devolução é feita "agora" (conta no dia de hoje).
 */
let ctx: Contexto;
let morango: { id: string }; // bandeja, R$ 12,00
let laranja: { id: string }; // kg, R$ 8,00
const dispositivoId = randomUUID();
let sequencia = 0;
// Ontem no fuso da loja (relativo, não fixo): venda com data de mais de 7 dias vira conflito DATA_RETROATIVA (infra-01).
const ONTEM = new Date(Date.now() - 27 * 3600_000).toISOString().slice(0, 10);
const HOJE = dataLocal(new Date());

async function req(token: string | null, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) {
  const r = await ctx.app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload: payload as object }),
    headers: token ? comToken(token) : {},
  });
  return { status: r.statusCode, corpo: r.body ? (r.json() as any) : null };
}

async function saldo(produtoId: string): Promise<number> {
  return (await req(ctx.tokens.admin, 'GET', `/api/produtos/${produtoId}`)).corpo.saldoMilesimos;
}

/** 2 bandejas de morango (2400) + 1,5 kg de laranja (1200) = 3600. */
async function vender(over: Record<string, unknown> = {}) {
  sequencia += 1;
  const v = {
    id: randomUUID(),
    sequencia,
    criadaEm: `${ONTEM}T10:00:00-03:00`,
    itens: [
      { produtoId: morango.id, quantidadeMilesimos: 2000, precoUnitarioCentavos: 1200 },
      { produtoId: laranja.id, quantidadeMilesimos: 1500, precoUnitarioCentavos: 800 },
    ],
    pagamentos: [{ forma: 'DINHEIRO', valorCentavos: 3600 }],
    totalCentavos: 3600,
    ...over,
  };
  const r = await req(ctx.tokens.operador, 'POST', '/api/vendas/sincronizar', { dispositivoId, dispositivoNome: 'Caixa 1', vendas: [v] });
  expect(r.corpo.resultados[0].status, JSON.stringify(r.corpo)).toBe('APLICADA');
  const detalhe = (await req(ctx.tokens.admin, 'GET', `/api/vendas/${v.id}`)).corpo;
  const itemDe = (produtoId: string) => detalhe.itens.find((i: any) => i.produtoId === produtoId).id as string;
  return { id: v.id, morangoItem: itemDe(morango.id), laranjaItem: itemDe(laranja.id) };
}

function devolver(vendaId: string, itens: { itemId: string; quantidadeMilesimos: number }[], token = ctx.tokens.admin, extra = {}) {
  return req(token, 'POST', `/api/vendas/${vendaId}/devolucoes`, { motivo: 'fruta passada', itens, ...extra });
}

beforeAll(async () => {
  ctx = await novoContexto();
  const criar = async (dados: Record<string, unknown>) => (await req(ctx.tokens.admin, 'POST', '/api/produtos', dados)).corpo;
  morango = await criar({ codigoCurto: 1, nome: 'Morango', unidade: 'BANDEJA', precoCentavos: 1200 });
  laranja = await criar({ codigoCurto: 2, nome: 'Laranja', unidade: 'KG', precoCentavos: 800 });
  await req(ctx.tokens.admin, 'POST', '/api/compras', {
    itens: [
      { produtoId: morango.id, quantidadeMilesimos: 100_000 },
      { produtoId: laranja.id, quantidadeMilesimos: 100_000 },
    ],
  });
});
afterAll(async () => {
  await ctx.fechar();
});

describe('devolução parcial (Q-015)', () => {
  it('só ADMIN devolve; motivo obrigatório; estoque volta com movimentação DEVOLUCAO; registra quem fez', async () => {
    const v = await vender();
    const antes = await saldo(morango.id);
    const pedido = [{ itemId: v.morangoItem, quantidadeMilesimos: 1000 }];
    expect((await devolver(v.id, pedido, ctx.tokens.operador)).status).toBe(403);
    expect((await devolver(v.id, pedido, ctx.tokens.consulta)).status).toBe(403);
    expect((await req(ctx.tokens.admin, 'POST', `/api/vendas/${v.id}/devolucoes`, { itens: pedido })).status).toBe(400);
    expect((await devolver(randomUUID(), pedido)).status).toBe(404);

    const r = await devolver(v.id, pedido);
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    expect(r.corpo.devolvidoCentavos).toBe(1200);
    expect(r.corpo.status).toBe('CONCLUIDA');
    expect(r.corpo.devolucoes).toHaveLength(1);
    expect(r.corpo.devolucoes[0]).toMatchObject({
      motivo: 'fruta passada',
      valorCentavos: 1200,
      usuarioNome: 'Ketlyn',
      pagamentos: [{ forma: 'DINHEIRO', valorCentavos: 1200 }],
    });
    expect(r.corpo.itens.find((i: any) => i.id === v.morangoItem).devolvidoMilesimos).toBe(1000);
    expect(await saldo(morango.id)).toBe(antes + 1000);

    const movs = await ctx.banco.query<{ tipo: string; delta: unknown; origem_tipo: string }>(
      `SELECT tipo, delta_milesimos AS delta, origem_tipo FROM movimentacao_estoque WHERE origem_id = $1`,
      [r.corpo.devolucoes[0].id],
    );
    expect(movs.map((m) => [m.tipo, Number(m.delta), m.origem_tipo])).toEqual([['DEVOLUCAO', 1000, 'DEVOLUCAO']]);
  });

  it('não devolve mais do que foi vendido, somando devoluções anteriores; bandeja só inteira', async () => {
    const v = await vender();
    expect((await devolver(v.id, [{ itemId: v.morangoItem, quantidadeMilesimos: 3000 }])).status).toBe(400);
    expect((await devolver(v.id, [{ itemId: v.morangoItem, quantidadeMilesimos: 500 }])).status).toBe(400);
    expect((await devolver(v.id, [{ itemId: randomUUID(), quantidadeMilesimos: 1000 }])).status).toBe(400);
    expect((await devolver(v.id, [{ itemId: v.laranjaItem, quantidadeMilesimos: 1000 }])).status).toBe(201);
    const r = await devolver(v.id, [{ itemId: v.laranjaItem, quantidadeMilesimos: 600 }]);
    expect(r.status).toBe(400);
    expect(r.corpo.erro).toMatch(/só dá para devolver 0,500 kg/);
    // devolvendo todo o resto, a soma fecha com o total da venda
    const fim = await devolver(v.id, [
      { itemId: v.laranjaItem, quantidadeMilesimos: 500 },
      { itemId: v.morangoItem, quantidadeMilesimos: 2000 },
    ]);
    expect(fim.status).toBe(201);
    expect(fim.corpo.devolvidoCentavos).toBe(3600);
    expect((await devolver(v.id, [{ itemId: v.morangoItem, quantidadeMilesimos: 1000 }])).status).toBe(400);
  });

  it('reenviar a mesma devolução (mesmo id) não duplica', async () => {
    const v = await vender();
    const id = randomUUID();
    const pedido = [{ itemId: v.morangoItem, quantidadeMilesimos: 1000 }];
    expect((await devolver(v.id, pedido, ctx.tokens.admin, { id })).status).toBe(201);
    const antes = await saldo(morango.id);
    const re = await devolver(v.id, pedido, ctx.tokens.admin, { id });
    expect(re.status).toBe(200);
    expect(re.corpo.devolucoes).toHaveLength(1);
    expect(await saldo(morango.id)).toBe(antes);
  });

  it('venda com devolução não pode ser cancelada; venda cancelada não aceita devolução', async () => {
    const v = await vender();
    expect((await devolver(v.id, [{ itemId: v.morangoItem, quantidadeMilesimos: 1000 }])).status).toBe(201);
    expect((await req(ctx.tokens.admin, 'POST', `/api/vendas/${v.id}/cancelar`, { motivo: 'desistiu' })).status).toBe(409);

    const w = await vender();
    expect((await req(ctx.tokens.admin, 'POST', `/api/vendas/${w.id}/cancelar`, { motivo: 'desistiu' })).status).toBe(200);
    expect((await devolver(w.id, [{ itemId: w.morangoItem, quantidadeMilesimos: 1000 }])).status).toBe(409);
  });

  it('fiado: a parte fiada vira ESTORNO_DEBITO ligado ao débito da venda', async () => {
    const cli = (await req(ctx.tokens.admin, 'POST', '/api/clientes', { nome: 'Quitanda Boa', tipo: 'ATACADO' })).corpo;
    const v = await vender({
      clienteId: cli.id,
      pagamentos: [
        { forma: 'PIX', valorCentavos: 1200, contaRecebimento: 'C6' },
        { forma: 'FIADO', valorCentavos: 2400 },
      ],
    });
    const r = await devolver(v.id, [{ itemId: v.morangoItem, quantidadeMilesimos: 1000 }]);
    expect(r.status).toBe(201);
    expect(r.corpo.devolucoes[0].pagamentos).toEqual([
      { forma: 'PIX', valorCentavos: 400 },
      { forma: 'FIADO', valorCentavos: 800 },
    ]);
    const lanc = await ctx.banco.query<{ tipo: string; valor: unknown; estorna_id: string | null; id: string }>(
      'SELECT id, tipo, valor_centavos AS valor, estorna_id FROM lancamento_fiado WHERE cliente_id = $1 ORDER BY recebido_em, tipo',
      [cli.id],
    );
    const debito = lanc.find((l) => l.tipo === 'DEBITO')!;
    expect(lanc.filter((l) => l.tipo === 'ESTORNO_DEBITO').map((l) => [Number(l.valor), l.estorna_id])).toEqual([[800, debito.id]]);
  });

  it('dinheiro sai da gaveta do caixa aberto; totais do dia e relatórios descontam a devolução no dia em que foi feita', async () => {
    const sessaoId = randomUUID();
    const abrir = await req(ctx.tokens.operador, 'POST', '/api/caixa/abrir', { id: sessaoId, dispositivoId, fundoCentavos: 10_000 });
    expect(abrir.status).toBe(201);
    const esperadoAntes = abrir.corpo.sessao.resumo.gaveta.esperadoCentavos;

    const hojeAntes = (await req(ctx.tokens.admin, 'GET', `/api/vendas?data=${HOJE}`)).corpo.totais;
    const relAntes = (await req(ctx.tokens.admin, 'GET', `/api/relatorios/vendas?de=${HOJE}&ate=${HOJE}`)).corpo;
    const prodAntes = (await req(ctx.tokens.admin, 'GET', `/api/relatorios/produtos?de=${HOJE}&ate=${HOJE}`)).corpo;

    const v = await vender();
    expect((await devolver(v.id, [{ itemId: v.laranjaItem, quantidadeMilesimos: 500 }])).status).toBe(201); // R$ 4,00

    const sessao = (await req(ctx.tokens.operador, 'GET', `/api/caixa/sessao?dispositivoId=${dispositivoId}`)).corpo.sessao;
    expect(sessao.resumo.gaveta.devolucoesDinheiroCentavos).toBe(400);
    expect(sessao.resumo.gaveta.esperadoCentavos).toBe(esperadoAntes - 400);

    const hoje = (await req(ctx.tokens.admin, 'GET', `/api/vendas?data=${HOJE}`)).corpo.totais;
    expect(hoje.devolucoes.quantidade).toBe(hojeAntes.devolucoes.quantidade + 1);
    expect(hoje.devolucoes.totalCentavos).toBe(hojeAntes.devolucoes.totalCentavos + 400);
    expect(hoje.totalCentavos).toBe(hojeAntes.totalCentavos - 400);
    expect(hoje.porForma.DINHEIRO).toBe(hojeAntes.porForma.DINHEIRO - 400);

    const rel = (await req(ctx.tokens.admin, 'GET', `/api/relatorios/vendas?de=${HOJE}&ate=${HOJE}`)).corpo;
    expect(rel.devolucoes.balcao.totalCentavos).toBe(relAntes.devolucoes.balcao.totalCentavos + 400);
    expect(rel.resumo.canais.BALCAO.totalCentavos).toBe(relAntes.resumo.canais.BALCAO.totalCentavos - 400);
    expect(rel.formasPagamento.balcao.DINHEIRO).toBe(relAntes.formasPagamento.balcao.DINHEIRO - 400);

    const prod = (await req(ctx.tokens.admin, 'GET', `/api/relatorios/produtos?de=${HOJE}&ate=${HOJE}`)).corpo;
    const qtdLaranja = (c: any) => c.produtos.find((p: any) => p.produtoId === laranja.id)?.quantidadeMilesimos ?? 0;
    expect(qtdLaranja(prod)).toBe(qtdLaranja(prodAntes) - 500);

    // o dia da venda (ontem) não muda
    const ontem = (await req(ctx.tokens.admin, 'GET', `/api/vendas?data=${ONTEM}`)).corpo;
    expect(ontem.vendas.find((x: any) => x.id === v.id)).toMatchObject({ totalCentavos: 3600, devolvidoCentavos: 400 });
  });
});

describe('estoque mínimo e reposição', () => {
  it('ADMIN define o mínimo; produto aparece na reposição quando saldo <= mínimo; valida pela unidade', async () => {
    const p = (
      await req(ctx.tokens.admin, 'POST', '/api/produtos', {
        codigoCurto: 30,
        nome: 'Abacaxi',
        unidade: 'UN',
        precoCentavos: 900,
        estoqueMinimoMilesimos: 5000,
      })
    ).corpo;
    expect(p).toMatchObject({ estoqueMinimoMilesimos: 5000, abaixoDoMinimo: true, saldoMilesimos: 0 });

    let rep = (await req(ctx.tokens.operador, 'GET', '/api/estoque/reposicao')).corpo;
    expect(rep.produtos.find((x: any) => x.id === p.id)).toMatchObject({ faltaMilesimos: 5000, estoqueMinimoMilesimos: 5000 });

    await req(ctx.tokens.admin, 'POST', '/api/compras', { itens: [{ produtoId: p.id, quantidadeMilesimos: 6000 }] });
    rep = (await req(ctx.tokens.operador, 'GET', '/api/estoque/reposicao')).corpo;
    expect(rep.produtos.some((x: any) => x.id === p.id)).toBe(false);
    // morango/laranja sem mínimo nunca aparecem
    expect(rep.produtos.some((x: any) => x.id === morango.id)).toBe(false);

    expect((await req(ctx.tokens.operador, 'PATCH', `/api/produtos/${p.id}`, { estoqueMinimoMilesimos: 8000 })).status).toBe(403);
    expect((await req(ctx.tokens.admin, 'PATCH', `/api/produtos/${p.id}`, { estoqueMinimoMilesimos: 1500 })).status).toBe(400);
    const alt = await req(ctx.tokens.admin, 'PATCH', `/api/produtos/${p.id}`, { estoqueMinimoMilesimos: 8000 });
    expect(alt.corpo).toMatchObject({ estoqueMinimoMilesimos: 8000, abaixoDoMinimo: true });
    rep = (await req(ctx.tokens.consulta, 'GET', '/api/estoque/reposicao')).corpo;
    expect(rep.produtos.find((x: any) => x.id === p.id).faltaMilesimos).toBe(2000);

    const sem = await req(ctx.tokens.admin, 'PATCH', `/api/produtos/${p.id}`, { estoqueMinimoMilesimos: null });
    expect(sem.corpo).toMatchObject({ estoqueMinimoMilesimos: null, abaixoDoMinimo: false });
    expect((await req(null, 'GET', '/api/estoque/reposicao')).status).toBe(401);
  });
});
