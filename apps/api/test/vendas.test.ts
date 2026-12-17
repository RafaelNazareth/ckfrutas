import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eanDoLivrinho } from '@frutas/dominio';
import { comToken, novoContexto, type Contexto } from './ajuda.ts';
import { URL_PHP } from './ajudaPhp.ts';

let ctx: Contexto;
let morango: { id: string }; // bandeja, R$ 12,00
let laranja: { id: string }; // kg, R$ 7,99
let suco: { id: string }; // garrafa, R$ 8,50, EAN de fábrica
const dispositivoId = randomUUID();
let sequencia = 0;

/** Datas sempre no passado (a API trata futuro como relógio divergente). */
// Ontem no fuso da loja (relativo, não fixo): venda com data de mais de 7 dias vira conflito DATA_RETROATIVA (infra-01).
const ONTEM = new Date(Date.now() - 27 * 3600_000).toISOString().slice(0, 10);
const instanteOntem = (hora = '10:00') => `${ONTEM}T${hora}:00-03:00`;

async function req(token: string | null, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) {
  const r = await ctx.app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload: payload as object }),
    headers: token ? comToken(token) : {},
  });
  return { status: r.statusCode, corpo: r.body ? (r.json() as any) : null };
}

async function criarProduto(dados: Record<string, unknown>) {
  const r = await req(ctx.tokens.admin, 'POST', '/api/produtos', dados);
  expect(r.status, JSON.stringify(r.corpo)).toBe(201);
  return r.corpo as { id: string };
}

async function saldo(produtoId: string): Promise<number> {
  const r = await req(ctx.tokens.admin, 'GET', `/api/produtos/${produtoId}`);
  return r.corpo.saldoMilesimos;
}

function venda(over: Record<string, unknown> = {}) {
  sequencia += 1;
  return {
    id: randomUUID(),
    sequencia,
    criadaEm: instanteOntem(),
    itens: [{ produtoId: morango.id, quantidadeMilesimos: 2000, precoUnitarioCentavos: 1200 }],
    pagamentos: [{ forma: 'PIX', valorCentavos: 2400, contaRecebimento: 'C6' }],
    totalCentavos: 2400,
    ...over,
  };
}

async function sincronizar(vendas: unknown[], token = ctx.tokens.operador) {
  return req(token, 'POST', '/api/vendas/sincronizar', { dispositivoId, dispositivoNome: 'Caixa 1', vendas });
}

beforeAll(async () => {
  ctx = await novoContexto();
  morango = await criarProduto({ codigoCurto: 1, nome: 'Morango', unidade: 'BANDEJA', precoCentavos: 1200 });
  laranja = await criarProduto({ codigoCurto: 2, nome: 'Laranja pera', unidade: 'KG', precoCentavos: 799 });
  suco = await criarProduto({
    codigoCurto: 50,
    nome: 'Suco de uva 300ml',
    unidade: 'GARRAFA',
    precoCentavos: 850,
    codigosBarras: ['7891000100103'],
  });
  await req(ctx.tokens.admin, 'POST', '/api/compras', {
    itens: [
      { produtoId: morango.id, quantidadeMilesimos: 100_000 },
      { produtoId: laranja.id, quantidadeMilesimos: 50_000 },
    ],
  });
});
afterAll(async () => {
  await ctx.fechar();
});

describe('catálogo do caixa (offline)', () => {
  it('entrega produtos ativos com código curto, EAN do livrinho, códigos de barras, preço e unidade', async () => {
    const r = await req(ctx.tokens.operador, 'GET', '/api/caixa/catalogo');
    expect(r.status).toBe(200);
    expect(typeof r.corpo.versao).toBe('string');
    const m = r.corpo.produtos.find((p: any) => p.id === morango.id);
    expect(m).toMatchObject({
      codigoCurto: 1,
      eanLivrinho: eanDoLivrinho(1),
      nome: 'Morango',
      unidade: 'BANDEJA',
      fracionavel: false,
      precoCentavos: 1200,
      esgotado: false,
    });
    expect(r.corpo.produtos.find((p: any) => p.id === suco.id).codigosBarras).toEqual(['7891000100103']);
    expect(r.corpo.contasRecebimento.map((c: any) => c.codigo)).toContain('ITAU_REDE');
    expect(r.corpo.formasPagamento).toContain('FIADO');
  });

  it('traz a tecla rápida (botaoCaixa, icone) e a categoria do botão; mudar o ícone muda a versão', async () => {
    const r1 = await req(ctx.tokens.operador, 'GET', '/api/caixa/catalogo');
    expect(r1.corpo.produtos.find((p: any) => p.id === laranja.id)).toMatchObject({
      botaoCaixa: false,
      icone: null,
      categoriaNome: null,
    });
    await req(ctx.tokens.admin, 'PATCH', `/api/produtos/${laranja.id}`, { botaoCaixa: true, icone: '🍊' });
    const r2 = await req(ctx.tokens.operador, 'GET', `/api/caixa/catalogo?versao=${r1.corpo.versao}`);
    expect(r2.corpo.alterado).toBe(true);
    expect(r2.corpo.produtos.find((p: any) => p.id === laranja.id)).toMatchObject({ botaoCaixa: true, icone: '🍊' });
    await req(ctx.tokens.admin, 'PATCH', `/api/produtos/${laranja.id}`, { botaoCaixa: false, icone: null });
  });

  it('com a versão atual responde sem a lista; muda quando o catálogo muda', async () => {
    const v1 = (await req(ctx.tokens.operador, 'GET', '/api/caixa/catalogo')).corpo.versao;
    const igual = await req(ctx.tokens.operador, 'GET', `/api/caixa/catalogo?versao=${v1}`);
    expect(igual.corpo).toEqual({ versao: v1, alterado: false });
    await req(ctx.tokens.admin, 'POST', `/api/produtos/${suco.id}/esgotado`, { esgotado: true });
    const novo = await req(ctx.tokens.operador, 'GET', `/api/caixa/catalogo?versao=${v1}`);
    expect(novo.corpo.alterado).toBe(true);
    expect(novo.corpo.versao).not.toBe(v1);
    expect(novo.corpo.produtos.find((p: any) => p.id === suco.id).esgotado).toBe(true);
    await req(ctx.tokens.admin, 'POST', `/api/produtos/${suco.id}/esgotado`, { esgotado: false });
  });

  it('CONSULTA e sem login não acessam', async () => {
    expect((await req(ctx.tokens.consulta, 'GET', '/api/caixa/catalogo')).status).toBe(403);
    expect((await req(null, 'GET', '/api/caixa/catalogo')).status).toBe(401);
  });
});

describe('sincronização de vendas do balcão', () => {
  it('venda simples: aplica, congela nome/preço e baixa o estoque', async () => {
    const antes = await saldo(morango.id);
    const v = venda();
    const r = await sincronizar([v]);
    expect(r.status).toBe(200);
    expect(r.corpo.resultados).toEqual([{ id: v.id, status: 'APLICADA', totalCentavos: 2400, conflitos: [] }]);
    expect(await saldo(morango.id)).toBe(antes - 2000);

    const d = await req(ctx.tokens.operador, 'GET', `/api/vendas/${v.id}`);
    expect(d.status).toBe(200);
    expect(d.corpo).toMatchObject({
      id: v.id,
      canal: 'BALCAO',
      status: 'CONCLUIDA',
      sequencia: v.sequencia,
      dispositivoId,
      usuarioNome: 'Funcionário',
      subtotalCentavos: 2400,
      descontoCentavos: 0,
      totalCentavos: 2400,
      trocoCentavos: 0,
      criadaEm: new Date(v.criadaEm).toISOString(),
    });
    expect(d.corpo.itens).toEqual([
      expect.objectContaining({
        produtoId: morango.id,
        nome: 'Morango',
        unidade: 'BANDEJA',
        codigoCurto: 1,
        quantidadeMilesimos: 2000,
        precoUnitarioCentavos: 1200,
        subtotalCentavos: 2400,
      }),
    ]);
    expect(d.corpo.pagamentos).toEqual([
      { forma: 'PIX', valorCentavos: 2400, recebidoCentavos: null, contaRecebimento: 'C6' },
    ]);
    const movs = await ctx.banco.query<{ tipo: string; delta_milesimos: unknown; origem_id: string }>(
      "SELECT tipo, delta_milesimos, origem_id FROM movimentacao_estoque WHERE origem_tipo = 'VENDA' AND origem_id = $1",
      [v.id],
    );
    expect(movs.map((m) => [m.tipo, Number(m.delta_milesimos)])).toEqual([['VENDA_BALCAO', -2000]]);
  });

  it('venda por peso com troco e cartão em maquininha', async () => {
    const v = venda({
      itens: [
        { produtoId: laranja.id, quantidadeMilesimos: 1350, precoUnitarioCentavos: 799, origemPeso: 'BALANCA' },
        { produtoId: morango.id, quantidadeMilesimos: 1000, precoUnitarioCentavos: 1200, codigoLido: eanDoLivrinho(1) },
      ],
      pagamentos: [
        { forma: 'DINHEIRO', valorCentavos: 1079, recebidoCentavos: 2000 },
        { forma: 'CARTAO_DEBITO', valorCentavos: 1200, contaRecebimento: 'BRADESCO_CIELO' },
      ],
      totalCentavos: 2279,
    });
    const antes = await saldo(laranja.id);
    const r = await sincronizar([v]);
    expect(r.corpo.resultados[0]).toMatchObject({ status: 'APLICADA', totalCentavos: 2279 });
    expect(await saldo(laranja.id)).toBe(antes - 1350);
    const d = (await req(ctx.tokens.admin, 'GET', `/api/vendas/${v.id}`)).corpo;
    expect(d.trocoCentavos).toBe(921);
    expect(d.itens[0]).toMatchObject({ quantidadeMilesimos: 1350, subtotalCentavos: 1079, origemPeso: 'BALANCA' });
    expect(d.itens[1].codigoLido).toBe(eanDoLivrinho(1));
  });

  it('idempotente: reenvio devolve JA_APLICADA e não duplica venda nem estoque', async () => {
    const v = venda();
    await sincronizar([v]);
    const depoisPrimeiro = await saldo(morango.id);
    const r = await sincronizar([v]);
    expect(r.corpo.resultados).toEqual([{ id: v.id, status: 'JA_APLICADA', totalCentavos: 2400, conflitos: [] }]);
    expect(await saldo(morango.id)).toBe(depoisPrimeiro);
    const contagem = await ctx.banco.query<{ n: number }>('SELECT count(*)::int AS n FROM venda WHERE id = $1', [v.id]);
    expect(contagem[0]?.n).toBe(1);
  });

  it('lote com uma inválida: as outras são aplicadas; a rejeição é estável no reenvio', async () => {
    const boa1 = venda();
    const fracao = venda({ itens: [{ produtoId: morango.id, quantidadeMilesimos: 1500, precoUnitarioCentavos: 1200 }], totalCentavos: 1800, pagamentos: [{ forma: 'PIX', valorCentavos: 1800 }] });
    const boa2 = venda();
    const r = await sincronizar([boa1, fracao, boa2]);
    expect(r.status).toBe(200);
    expect(r.corpo.resultados.map((x: any) => x.status)).toEqual(['APLICADA', 'REJEITADA', 'APLICADA']);
    expect(r.corpo.resultados[1].motivo).toMatch(/inteira/);
    expect((await req(ctx.tokens.admin, 'GET', `/api/vendas/${fracao.id}`)).status).toBe(404);

    const reenvio = await sincronizar([fracao]);
    expect(reenvio.corpo.resultados[0]).toMatchObject({ id: fracao.id, status: 'REJEITADA', motivo: r.corpo.resultados[1].motivo });
    const conflitos = await ctx.banco.query<{ tipo: string }>('SELECT tipo FROM conflito WHERE referencia_id = $1', [fracao.id]);
    expect(conflitos.map((c) => c.tipo)).toEqual(['OPERACAO_REJEITADA']);
  });

  it('rejeita: produto inexistente, total diferente do calculado, pagamento que não fecha, estrutura inválida', async () => {
    const semProduto = venda({ itens: [{ produtoId: randomUUID(), quantidadeMilesimos: 1000, precoUnitarioCentavos: 100 }], totalCentavos: 100, pagamentos: [{ forma: 'PIX', valorCentavos: 100 }] });
    const totalErrado = venda({ totalCentavos: 2500, pagamentos: [{ forma: 'PIX', valorCentavos: 2500 }] });
    const pagamentoCurto = venda({ pagamentos: [{ forma: 'PIX', valorCentavos: 2000 }] });
    const quebrada = { id: randomUUID(), sequencia: 999, itens: 'nada' };
    const semId = { foo: 1 };
    const r = await sincronizar([semProduto, totalErrado, pagamentoCurto, quebrada, semId]);
    const res = r.corpo.resultados;
    expect(res.map((x: any) => x.status)).toEqual(['REJEITADA', 'REJEITADA', 'REJEITADA', 'REJEITADA', 'REJEITADA']);
    expect(res[0].motivo).toMatch(/produto/);
    expect(res[1].motivo).toMatch(/total/);
    expect(res[2].motivo).toMatch(/soma dos pagamentos/);
    expect(res[3].id).toBe(quebrada.id);
    expect(res[4].id).toBeNull();
  });

  it('preço diferente do cadastro NÃO rejeita: vende pelo preço do caixa e registra conflito PRECO_DIVERGENTE', async () => {
    const v = venda({
      itens: [{ produtoId: morango.id, quantidadeMilesimos: 1000, precoUnitarioCentavos: 1000 }],
      pagamentos: [{ forma: 'DINHEIRO', valorCentavos: 1000 }],
      totalCentavos: 1000,
    });
    const r = await sincronizar([v]);
    expect(r.corpo.resultados[0].status).toBe('APLICADA');
    expect(r.corpo.resultados[0].conflitos.map((c: any) => c.tipo)).toEqual(['PRECO_DIVERGENTE']);
    const d = (await req(ctx.tokens.admin, 'GET', `/api/vendas/${v.id}`)).corpo;
    expect(d.itens[0]).toMatchObject({ precoUnitarioCentavos: 1000, precoCadastroCentavos: 1200 });
  });

  it('venda sem estoque é aplicada e gera conflito ESTOQUE_NEGATIVO (doc 11 §11.1)', async () => {
    const v = venda({
      itens: [{ produtoId: suco.id, quantidadeMilesimos: 2000, precoUnitarioCentavos: 850 }],
      pagamentos: [{ forma: 'DINHEIRO', valorCentavos: 1700 }],
      totalCentavos: 1700,
    });
    const r = await sincronizar([v]);
    expect(r.corpo.resultados[0].status).toBe('APLICADA');
    expect(r.corpo.resultados[0].conflitos.map((c: any) => c.tipo)).toEqual(['ESTOQUE_NEGATIVO']);
    expect(await saldo(suco.id)).toBe(-2000);
  });

  it('desconto: venda já feita pelo operador é APLICADA com conflito DESCONTO_SEM_PERMISSAO; admin sem conflito (Q-020)', async () => {
    const comDesconto = () =>
      venda({ descontoCentavos: 400, totalCentavos: 2000, pagamentos: [{ forma: 'DINHEIRO', valorCentavos: 2000 }] });
    const r1 = await sincronizar([comDesconto()]);
    expect(r1.corpo.resultados[0]).toMatchObject({ status: 'APLICADA', totalCentavos: 2000 });
    expect(r1.corpo.resultados[0].conflitos.map((c: any) => c.tipo)).toEqual(['DESCONTO_SEM_PERMISSAO']);
    const r2 = await sincronizar([comDesconto()], ctx.tokens.admin);
    expect(r2.corpo.resultados[0]).toMatchObject({ status: 'APLICADA', totalCentavos: 2000, conflitos: [] });
  });

  it('fiado no balcão: exige cliente e lança DÉBITO no fiado ligado à venda', async () => {
    const cli = await req(ctx.tokens.admin, 'POST', '/api/clientes', { nome: 'Padaria Sol', tipo: 'ATACADO' });
    expect(cli.status).toBe(201);
    const pagamentos = [
      { forma: 'PIX', valorCentavos: 400 },
      { forma: 'FIADO', valorCentavos: 2000 },
    ];
    const semCliente = await sincronizar([venda({ pagamentos })]);
    expect(semCliente.corpo.resultados[0].status).toBe('REJEITADA');
    const clienteInexistente = await sincronizar([venda({ pagamentos, clienteId: randomUUID() })]);
    expect(clienteInexistente.corpo.resultados[0].motivo).toMatch(/cliente/);

    const v = venda({ pagamentos, clienteId: cli.corpo.id });
    expect((await sincronizar([v])).corpo.resultados[0].status).toBe('APLICADA');
    const lanc = await ctx.banco.query<{ tipo: string; valor_centavos: unknown; venda_id: string }>(
      'SELECT tipo, valor_centavos, venda_id FROM lancamento_fiado WHERE cliente_id = $1',
      [cli.corpo.id],
    );
    expect(lanc.map((l) => [l.tipo, Number(l.valor_centavos), l.venda_id])).toEqual([['DEBITO', 2000, v.id]]);

    // cancelar estorna o débito
    const c = await req(ctx.tokens.admin, 'POST', `/api/vendas/${v.id}/cancelar`, { motivo: 'cliente desistiu' });
    expect(c.status).toBe(200);
    const saldos = await ctx.banco.query<{ tipo: string }>(
      'SELECT tipo FROM lancamento_fiado WHERE cliente_id = $1 ORDER BY recebido_em, tipo',
      [cli.corpo.id],
    );
    expect(saldos.map((l) => l.tipo).sort()).toEqual(['DEBITO', 'ESTORNO_DEBITO']);
  });

  it('venda com relógio no futuro é aplicada com conflito RELOGIO_DIVERGENTE', async () => {
    const futuro = new Date(Date.now() + 2 * 3600_000).toISOString();
    const r = await sincronizar([venda({ criadaEm: futuro })]);
    expect(r.corpo.resultados[0].status).toBe('APLICADA');
    expect(r.corpo.resultados[0].conflitos.map((c: any) => c.tipo)).toContain('RELOGIO_DIVERGENTE');
  });

  it.runIf(URL_PHP)('OPERADOR enviando venda em nome da ADMIN: conflitos AUTORIA_DIFERENTE e DESCONTO_SEM_PERMISSAO; guarda quem sincronizou (infra-01)', async () => {
    const usuarios = await ctx.banco.query<{ id: string; login: string }>('SELECT id, login FROM usuario');
    const admin = usuarios.find((u) => u.login === 'ketlyn')!.id;
    const operador = usuarios.find((u) => u.login === 'caixa1')!.id;
    const v = venda({ usuarioId: admin, descontoCentavos: 400, totalCentavos: 2000, pagamentos: [{ forma: 'DINHEIRO', valorCentavos: 2000 }] });
    const r = await sincronizar([v]);
    expect(r.corpo.resultados[0].status).toBe('APLICADA');
    expect(r.corpo.resultados[0].conflitos.map((c: any) => c.tipo).sort()).toEqual(['AUTORIA_DIFERENTE', 'DESCONTO_SEM_PERMISSAO']);
    const [linha] = await ctx.banco.query<{ usuario_id: string; sincronizado_por_usuario_id: string }>(
      'SELECT usuario_id, sincronizado_por_usuario_id FROM venda WHERE id = $1',
      [v.id],
    );
    expect(linha).toEqual({ usuario_id: admin, sincronizado_por_usuario_id: operador });
    // A ADMIN sincronizando venda do operador (troca de operador no caixa) segue sem conflito de autoria.
    const doOperador = venda({ usuarioId: operador });
    const r2 = await sincronizar([doOperador], ctx.tokens.admin);
    expect(r2.corpo.resultados[0]).toMatchObject({ status: 'APLICADA', conflitos: [] });
  });

  it.runIf(URL_PHP)('venda com data muito antiga é aplicada com conflito DATA_RETROATIVA (infra-01)', async () => {
    const r = await sincronizar([venda({ criadaEm: '2020-01-07T12:00:00.000Z' })]);
    expect(r.corpo.resultados[0].status).toBe('APLICADA');
    expect(r.corpo.resultados[0].conflitos.map((c: any) => c.tipo)).toContain('DATA_RETROATIVA');
    const recente = await sincronizar([venda({ criadaEm: new Date(Date.now() - 2 * 24 * 3600_000).toISOString() })]);
    expect(recente.corpo.resultados[0].conflitos.map((c: any) => c.tipo)).not.toContain('DATA_RETROATIVA');
  });

  it('lacuna na sequência do caixa é aplicada com conflito LACUNA_SEQUENCIA', async () => {
    sequencia += 5;
    const r = await sincronizar([venda()]);
    expect(r.corpo.resultados[0].status).toBe('APLICADA');
    expect(r.corpo.resultados[0].conflitos.map((c: any) => c.tipo)).toContain('LACUNA_SEQUENCIA');
  });

  it('permissões: CONSULTA e sem login não sincronizam; lote vazio ou sem dispositivo é 400', async () => {
    expect((await sincronizar([venda()], ctx.tokens.consulta)).status).toBe(403);
    expect((await req(null, 'POST', '/api/vendas/sincronizar', { dispositivoId, vendas: [] })).status).toBe(401);
    expect((await req(ctx.tokens.operador, 'POST', '/api/vendas/sincronizar', { vendas: [venda()] })).status).toBe(400);
    expect((await sincronizar([])).status).toBe(400);
  });
});

describe('cancelamento', () => {
  it('só ADMIN cancela; estorna o estoque com movimentação compensatória e não apaga', async () => {
    const v = venda({
      itens: [{ produtoId: laranja.id, quantidadeMilesimos: 2500, precoUnitarioCentavos: 799 }],
      pagamentos: [{ forma: 'DINHEIRO', valorCentavos: 1998 }],
      totalCentavos: 1998,
    });
    await sincronizar([v]);
    const depoisVenda = await saldo(laranja.id);

    const corpo = { motivo: 'cliente devolveu' };
    expect((await req(ctx.tokens.operador, 'POST', `/api/vendas/${v.id}/cancelar`, corpo)).status).toBe(403);
    expect((await req(ctx.tokens.consulta, 'POST', `/api/vendas/${v.id}/cancelar`, corpo)).status).toBe(403);
    expect((await req(ctx.tokens.admin, 'POST', `/api/vendas/${v.id}/cancelar`, {})).status).toBe(400);

    const r = await req(ctx.tokens.admin, 'POST', `/api/vendas/${v.id}/cancelar`, corpo);
    expect(r.status).toBe(200);
    expect(r.corpo).toMatchObject({ id: v.id, status: 'CANCELADA', motivoCancelamento: 'cliente devolveu', canceladaPorNome: 'Ketlyn' });
    expect(await saldo(laranja.id)).toBe(depoisVenda + 2500);

    const movs = await ctx.banco.query<{ tipo: string; delta_milesimos: unknown }>(
      'SELECT tipo, delta_milesimos FROM movimentacao_estoque WHERE origem_id = $1 ORDER BY recebido_em, tipo',
      [v.id],
    );
    expect(movs.map((m) => [m.tipo, Number(m.delta_milesimos)]).sort()).toEqual([
      ['CANCELAMENTO_VENDA', 2500],
      ['VENDA_BALCAO', -2500],
    ]);

    expect((await req(ctx.tokens.admin, 'POST', `/api/vendas/${v.id}/cancelar`, corpo)).status).toBe(409);
    expect((await req(ctx.tokens.admin, 'POST', `/api/vendas/${randomUUID()}/cancelar`, corpo)).status).toBe(404);

    // reenvio da venda cancelada pelo caixa não "ressuscita" nem duplica
    const re = await sincronizar([v]);
    expect(re.corpo.resultados[0].status).toBe('JA_APLICADA');
    expect(await saldo(laranja.id)).toBe(depoisVenda + 2500);
  });
});

describe('lista do dia', () => {
  it('lista vendas do dia (fuso da loja) com totais por forma e por maquininha; canceladas à parte', async () => {
    const dia = '2026-11-02';
    const v1 = venda({
      criadaEm: `${dia}T08:00:00-03:00`,
      pagamentos: [{ forma: 'DINHEIRO', valorCentavos: 2400, recebidoCentavos: 5000 }],
    });
    const v2 = venda({
      criadaEm: `${dia}T23:50:00-03:00`, // 02:50Z do dia seguinte: conta no dia em que ocorreu (T-REL-02)
      pagamentos: [
        { forma: 'CARTAO_CREDITO', valorCentavos: 1400, contaRecebimento: 'ITAU_REDE' },
        { forma: 'PIX', valorCentavos: 1000, contaRecebimento: 'C6' },
      ],
    });
    const v3 = venda({ criadaEm: `${dia}T12:00:00-03:00` });
    const outroDia = venda({ criadaEm: '2026-11-01T23:59:00-03:00' });
    await sincronizar([v1, v2, v3, outroDia]);
    await req(ctx.tokens.admin, 'POST', `/api/vendas/${v3.id}/cancelar`, { motivo: 'teste de cancelamento' });

    const r = await req(ctx.tokens.consulta, 'GET', `/api/vendas?data=${dia}`);
    expect(r.status).toBe(200);
    expect(r.corpo.data).toBe(dia);
    expect(r.corpo.vendas.map((v: any) => v.id)).toEqual([v1.id, v3.id, v2.id]);
    expect(r.corpo.vendas[0]).toMatchObject({ status: 'CONCLUIDA', totalCentavos: 2400, quantidadeItens: 1, usuarioNome: 'Funcionário' });
    expect(r.corpo.vendas[0].formas).toEqual(['DINHEIRO']);
    expect(r.corpo.totais).toEqual({
      quantidadeVendas: 2,
      totalCentavos: 4800,
      descontoCentavos: 0,
      trocoCentavos: 2600,
      porForma: { DINHEIRO: 2400, PIX: 1000, CARTAO_DEBITO: 0, CARTAO_CREDITO: 1400, FIADO: 0 },
      porConta: [
        { forma: 'CARTAO_CREDITO', contaRecebimento: 'ITAU_REDE', valorCentavos: 1400 },
        { forma: 'DINHEIRO', contaRecebimento: null, valorCentavos: 2400 },
        { forma: 'PIX', contaRecebimento: 'C6', valorCentavos: 1000 },
      ],
      canceladas: { quantidade: 1, totalCentavos: 2400 },
      devolucoes: { quantidade: 0, totalCentavos: 0 },
    });
  });

  it('valida a data e as permissões', async () => {
    expect((await req(ctx.tokens.operador, 'GET', '/api/vendas?data=2026-13-01')).status).toBe(400);
    expect((await req(ctx.tokens.operador, 'GET', '/api/vendas?data=ontem')).status).toBe(400);
    expect((await req(ctx.tokens.operador, 'GET', `/api/vendas?data=${ONTEM}`)).status).toBe(200);
    expect((await req(null, 'GET', `/api/vendas?data=${ONTEM}`)).status).toBe(401);
    expect((await req(ctx.tokens.consulta, 'GET', `/api/vendas/${randomUUID()}`)).status).toBe(404);
  });
});
