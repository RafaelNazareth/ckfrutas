import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comToken, novoContexto, type Contexto } from './ajuda.ts';

/** Movimentos de caixa (doc 24). PROVISÓRIO: doc 19 item 4. */

let ctx: Contexto;
let morango: { id: string }; // R$ 12,00 a bandeja
const sequencias = new Map<string, number>();

async function req(token: string | null, method: 'GET' | 'POST', url: string, payload?: unknown) {
  const r = await ctx.app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload: payload as object }),
    headers: token ? comToken(token) : {},
  });
  return { status: r.statusCode, corpo: r.body ? (r.json() as any) : null };
}

/** Venda sincronizada pelo caixa `dispositivoId`. `criadaEm` padrão: agora (logo depois da abertura, nunca futuro). */
async function vender(
  dispositivoId: string,
  pagamentos: { forma: string; valorCentavos: number; recebidoCentavos?: number; contaRecebimento?: string }[],
  criadaEm = new Date().toISOString(),
) {
  const total = pagamentos.reduce((a, p) => a + p.valorCentavos, 0);
  const sequencia = (sequencias.get(dispositivoId) ?? 0) + 1;
  sequencias.set(dispositivoId, sequencia);
  const r = await req(ctx.tokens.operador, 'POST', '/api/vendas/sincronizar', {
    dispositivoId,
    vendas: [
      {
        id: randomUUID(),
        sequencia,
        criadaEm,
        itens: [{ produtoId: morango.id, quantidadeMilesimos: (total / 1200) * 1000, precoUnitarioCentavos: 1200 }],
        pagamentos,
        totalCentavos: total,
      },
    ],
  });
  expect(r.status, JSON.stringify(r.corpo)).toBe(200);
  expect(r.corpo.resultados[0].status, JSON.stringify(r.corpo)).toBe('APLICADA');
  return r.corpo.resultados[0];
}

async function abrir(dispositivoId: string, fundoCentavos: number, token = ctx.tokens.operador, id = randomUUID()) {
  return req(token, 'POST', '/api/caixa/abrir', { id, dispositivoId, fundoCentavos });
}

async function sessao(dispositivoId: string, token = ctx.tokens.operador) {
  return req(token, 'GET', `/api/caixa/sessao?dispositivoId=${dispositivoId}`);
}

beforeAll(async () => {
  ctx = await novoContexto();
  const r = await req(ctx.tokens.admin, 'POST', '/api/produtos', {
    codigoCurto: 1,
    nome: 'Morango',
    unidade: 'BANDEJA',
    precoCentavos: 1200,
  });
  expect(r.status).toBe(201);
  morango = r.corpo;
});
afterAll(async () => {
  await ctx.fechar();
});

describe('permissões', () => {
  it('sem login: 401; CONSULTA: 403 em tudo', async () => {
    const d = randomUUID();
    expect((await req(null, 'GET', `/api/caixa/sessao?dispositivoId=${d}`)).status).toBe(401);
    expect((await sessao(d, ctx.tokens.consulta)).status).toBe(403);
    expect((await abrir(d, 0, ctx.tokens.consulta)).status).toBe(403);
    const mov = { id: randomUUID(), sessaoId: randomUUID(), tipo: 'SANGRIA', valorCentavos: 100 };
    expect((await req(ctx.tokens.consulta, 'POST', '/api/caixa/movimentos', mov)).status).toBe(403);
    const fechar = { sessaoId: randomUUID(), contadoCentavos: 0 };
    expect((await req(ctx.tokens.consulta, 'POST', '/api/caixa/fechar', fechar)).status).toBe(403);
  });
});

describe('abertura', () => {
  it('caixa sem sessão: GET devolve null', async () => {
    const r = await sessao(randomUUID());
    expect(r.status).toBe(200);
    expect(r.corpo).toEqual({ sessao: null });
  });

  it('abre com fundo de troco e devolve a sessão com o esperado = fundo', async () => {
    const d = randomUUID();
    const id = randomUUID();
    const r = await abrir(d, 15000, ctx.tokens.operador, id);
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    expect(r.corpo.sessao).toMatchObject({
      id,
      dispositivoId: d,
      fundoCentavos: 15000,
      abertaPorNome: 'Funcionário',
      fechadaEm: null,
      movimentos: [],
    });
    expect(r.corpo.sessao.resumo.gaveta.esperadoCentavos).toBe(15000);
    const g = await sessao(d);
    expect(g.corpo.sessao.id).toBe(id);
  });

  it('fundo zero é permitido; negativo ou fração não', async () => {
    expect((await abrir(randomUUID(), 0)).status).toBe(201);
    expect((await abrir(randomUUID(), -1)).status).toBe(400);
    expect((await abrir(randomUUID(), 10.5)).status).toBe(400);
  });

  it('não abre duas vezes o mesmo caixa (400 com mensagem clara)', async () => {
    const d = randomUUID();
    expect((await abrir(d, 1000)).status).toBe(201);
    const r = await abrir(d, 2000);
    expect(r.status).toBe(400);
    expect(r.corpo.erro).toMatch(/já está aberto/);
  });

  it('reenviar a mesma abertura (mesmo id) é idempotente', async () => {
    const d = randomUUID();
    const id = randomUUID();
    expect((await abrir(d, 1000, ctx.tokens.operador, id)).status).toBe(201);
    const r = await abrir(d, 1000, ctx.tokens.operador, id);
    expect(r.status).toBe(200);
    expect(r.corpo.sessao.id).toBe(id);
    // mesmo id com outro conteúdo: conflito
    expect((await abrir(d, 9999, ctx.tokens.operador, id)).status).toBe(409);
  });

  it('dispositivoId precisa ser uuid', async () => {
    expect((await sessao('teste')).status).toBe(400);
    expect((await abrir('teste' as string, 0)).status).toBe(400);
  });
});

describe('vendas, sangria, suprimento e fechamento', () => {
  const d = randomUUID();
  const outro = randomUUID();
  let sessaoId: string;

  it('venda de antes da abertura e de outro caixa não entram no esperado', async () => {
    await vender(d, [{ forma: 'DINHEIRO', valorCentavos: 1200 }], '2026-11-04T10:00:00-03:00');
    const r = await abrir(d, 10000);
    expect(r.status).toBe(201);
    sessaoId = r.corpo.sessao.id;
    await vender(outro, [{ forma: 'DINHEIRO', valorCentavos: 2400 }]);
    const g = await sessao(d);
    expect(g.corpo.sessao.resumo.gaveta.vendasDinheiroCentavos).toBe(0);
    expect(g.corpo.sessao.resumo.quantidadeVendas).toBe(0);
  });

  it('vendas em dinheiro (sem o troco) entram; outras formas só aparecem por forma', async () => {
    await vender(d, [{ forma: 'DINHEIRO', valorCentavos: 2400, recebidoCentavos: 5000 }]); // troco 26,00
    await vender(d, [{ forma: 'PIX', valorCentavos: 1200, contaRecebimento: 'C6' }]);
    await vender(d, [
      { forma: 'DINHEIRO', valorCentavos: 1200 },
      { forma: 'CARTAO_DEBITO', valorCentavos: 1200, contaRecebimento: 'C6' },
    ]);
    const g = await sessao(d);
    const resumo = g.corpo.sessao.resumo;
    expect(resumo.quantidadeVendas).toBe(3);
    expect(resumo.totalVendasCentavos).toBe(6000);
    expect(resumo.porForma).toMatchObject({ DINHEIRO: 3600, PIX: 1200, CARTAO_DEBITO: 1200, CARTAO_CREDITO: 0, FIADO: 0 });
    expect(resumo.gaveta).toMatchObject({ fundoCentavos: 10000, vendasDinheiroCentavos: 3600, esperadoCentavos: 13600 });
  });

  it('suprimento soma; sangria subtrai; reenviar o mesmo movimento não duplica', async () => {
    const sup = { id: randomUUID(), sessaoId, tipo: 'SUPRIMENTO', valorCentavos: 5000, motivo: 'troco em moedas' };
    const r1 = await req(ctx.tokens.operador, 'POST', '/api/caixa/movimentos', sup);
    expect(r1.status, JSON.stringify(r1.corpo)).toBe(201);
    expect(r1.corpo.sessao.resumo.gaveta.esperadoCentavos).toBe(18600);
    const r2 = await req(ctx.tokens.operador, 'POST', '/api/caixa/movimentos', sup);
    expect(r2.status).toBe(200);
    expect(r2.corpo.sessao.resumo.gaveta.esperadoCentavos).toBe(18600);
    expect((await req(ctx.tokens.operador, 'POST', '/api/caixa/movimentos', { ...sup, valorCentavos: 1 })).status).toBe(409);

    const san = { id: randomUUID(), sessaoId, tipo: 'SANGRIA', valorCentavos: 10000, motivo: 'depósito' };
    const r3 = await req(ctx.tokens.operador, 'POST', '/api/caixa/movimentos', san);
    expect(r3.status).toBe(201);
    expect(r3.corpo.sessao.resumo.gaveta).toMatchObject({ suprimentosCentavos: 5000, sangriasCentavos: 10000, esperadoCentavos: 8600 });
    expect(r3.corpo.sessao.movimentos.map((m: any) => [m.tipo, m.valorCentavos, m.motivo, m.usuarioNome])).toEqual([
      ['SUPRIMENTO', 5000, 'troco em moedas', 'Funcionário'],
      ['SANGRIA', 10000, 'depósito', 'Funcionário'],
    ]);
  });

  it('sangria maior que o esperado: 400 com mensagem clara', async () => {
    const r = await req(ctx.tokens.operador, 'POST', '/api/caixa/movimentos', {
      id: randomUUID(),
      sessaoId,
      tipo: 'SANGRIA',
      valorCentavos: 8601,
    });
    expect(r.status).toBe(400);
    expect(r.corpo.erro).toMatch(/maior que o dinheiro esperado na gaveta/);
  });

  it('valor zero, tipo inválido, motivo longo e sessão inexistente são recusados', async () => {
    const base = { sessaoId, tipo: 'SUPRIMENTO', valorCentavos: 100 };
    const enviar = (c: object) => req(ctx.tokens.operador, 'POST', '/api/caixa/movimentos', { id: randomUUID(), ...c });
    expect((await enviar({ ...base, valorCentavos: 0 })).status).toBe(400);
    expect((await enviar({ ...base, tipo: 'SAQUE' })).status).toBe(400);
    expect((await enviar({ ...base, motivo: 'x'.repeat(121) })).status).toBe(400);
    expect((await enviar({ ...base, sessaoId: randomUUID() })).status).toBe(404);
  });

  it('fecha: grava contado e esperado, mostra a diferença e o resumo por forma', async () => {
    const r = await req(ctx.tokens.operador, 'POST', '/api/caixa/fechar', {
      sessaoId,
      contadoCentavos: 8500,
      observacao: 'faltou uma nota de 1',
    });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    const s = r.corpo.sessao;
    expect(s.fechadaEm).toBeTruthy();
    expect(s.fechadaPorNome).toBe('Funcionário');
    expect(s.contadoCentavos).toBe(8500);
    expect(s.esperadoCentavos).toBe(8600);
    expect(s.observacao).toBe('faltou uma nota de 1');
    expect(s.resumo.diferenca).toEqual({ diferencaCentavos: -100, situacao: 'FALTA' });
    expect(s.resumo.porForma.PIX).toBe(1200);
    expect(s.resumo.porConta).toEqual(
      expect.arrayContaining([{ forma: 'PIX', contaRecebimento: 'C6', valorCentavos: 1200 }]),
    );
    // não está mais aberta
    expect((await sessao(d)).corpo).toEqual({ sessao: null });
  });

  it('reenviar o mesmo fechamento devolve o mesmo resumo; fechar de novo com outro valor: 400', async () => {
    const r = await req(ctx.tokens.operador, 'POST', '/api/caixa/fechar', { sessaoId, contadoCentavos: 8500 });
    expect(r.status).toBe(200);
    expect(r.corpo.sessao.contadoCentavos).toBe(8500);
    const r2 = await req(ctx.tokens.operador, 'POST', '/api/caixa/fechar', { sessaoId, contadoCentavos: 9000 });
    expect(r2.status).toBe(400);
    expect(r2.corpo.erro).toMatch(/já foi fechado/);
  });

  it('sessão fechada não aceita movimento; o caixa pode abrir de novo', async () => {
    const r = await req(ctx.tokens.operador, 'POST', '/api/caixa/movimentos', {
      id: randomUUID(),
      sessaoId,
      tipo: 'SUPRIMENTO',
      valorCentavos: 100,
    });
    expect(r.status).toBe(400);
    expect(r.corpo.erro).toMatch(/fechado/);
    expect((await abrir(d, 0)).status).toBe(201);
  });

  it('venda cancelada não conta como dinheiro na gaveta', async () => {
    const d2 = randomUUID();
    const a = await abrir(d2, 0);
    const v = await vender(d2, [{ forma: 'DINHEIRO', valorCentavos: 1200 }]);
    expect((await sessao(d2)).corpo.sessao.resumo.gaveta.esperadoCentavos).toBe(1200);
    const c = await req(ctx.tokens.admin, 'POST', `/api/vendas/${v.id}/cancelar`, { motivo: 'cliente desistiu' });
    expect(c.status, JSON.stringify(c.corpo)).toBe(200);
    expect((await sessao(d2)).corpo.sessao.resumo.gaveta.esperadoCentavos).toBe(0);
    const f = await req(ctx.tokens.admin, 'POST', '/api/caixa/fechar', { sessaoId: a.corpo.sessao.id, contadoCentavos: 0 });
    expect(f.corpo.sessao.resumo.diferenca).toEqual({ diferencaCentavos: 0, situacao: 'CONFERE' });
  });

  it('fechar: contado negativo 400; sessão inexistente 404', async () => {
    expect((await req(ctx.tokens.operador, 'POST', '/api/caixa/fechar', { sessaoId, contadoCentavos: -1 })).status).toBe(400);
    expect((await req(ctx.tokens.operador, 'POST', '/api/caixa/fechar', { sessaoId: randomUUID(), contadoCentavos: 0 })).status).toBe(
      404,
    );
  });
});
