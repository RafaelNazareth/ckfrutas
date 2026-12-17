import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataLocal } from '@frutas/dominio';
import { clienteDeTeste, comToken, novoContexto, type Contexto } from './ajuda.ts';

/**
 * Relatórios (bloco 6, doc 22): três canais — balcão (vendas do caixa), atacado (entregas lançadas no fiado) e
 * site (pedidos pagos). Datas SEMPRE no passado. Período usado: 02/11/2026 a 05/11/2026 (fuso da loja).
 */

let ctx: Contexto;
const dispositivoId = randomUUID();
let sequencia = 0;
let morango: string; // bandeja, R$ 12,00
let laranja: string; // kg, R$ 7,99
let atacadista: string;
let varejo: string;

const PERIODO = 'de=2026-11-02&ate=2026-11-05';
const h = (data: string, hora: string) => `${data}T${hora}:00-03:00`;

type Metodo = 'GET' | 'POST';
async function req(token: string | null, method: Metodo, url: string, payload?: unknown) {
  const r = await ctx.app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload: payload as object }),
    headers: token ? comToken(token) : {},
    // Pedido do site: cada um de um endereço (freio por endereço tem teste próprio — ver clienteDeTeste).
    ...(method === 'POST' && url === '/api/loja/pedidos' ? { remoteAddress: clienteDeTeste().ip } : {}),
  });
  let corpo: any = null;
  try {
    corpo = r.body ? r.json() : null;
  } catch {
    corpo = null;
  }
  return { status: r.statusCode, corpo, texto: r.body, headers: r.headers };
}

async function vender(criadaEm: string, itens: { produtoId: string; q: number; preco: number }[], pagamentos: object[], clienteId?: string) {
  sequencia += 1;
  const id = randomUUID();
  const total = (pagamentos as { valorCentavos: number }[]).reduce((s, p) => s + p.valorCentavos, 0);
  const r = await req(ctx.tokens.operador, 'POST', '/api/vendas/sincronizar', {
    dispositivoId,
    dispositivoNome: 'Caixa 1',
    vendas: [
      {
        id,
        sequencia,
        criadaEm,
        clienteId,
        itens: itens.map((i) => ({ produtoId: i.produtoId, quantidadeMilesimos: i.q, precoUnitarioCentavos: i.preco })),
        pagamentos,
        totalCentavos: total,
      },
    ],
  });
  expect(r.corpo.resultados[0].status, JSON.stringify(r.corpo)).toBe('APLICADA');
  return id;
}

async function lancar(clienteId: string, corpo: Record<string, unknown>) {
  const r = await req(ctx.tokens.admin, 'POST', `/api/clientes/${clienteId}/lancamentos`, corpo);
  expect(r.status, r.texto).toBe(201);
  return r.corpo.id as string;
}

async function pedidoSite(itens: { produtoId: string; quantidadeMilesimos: number }[], pagamento: 'PIX' | 'CARTAO', pagar: boolean) {
  const r = await req(null, 'POST', '/api/loja/pedidos', {
    idempotencia: randomUUID(),
    cliente: { nome: 'Maria da Silva', telefone: clienteDeTeste().telefone },
    entrega: { tipo: 'RETIRADA' },
    pagamento,
    itens,
  });
  expect(r.status, r.texto).toBe(201);
  const codigo = r.corpo.pedido.codigo as string;
  if (pagar) expect((await req(null, 'POST', `/api/loja/pedidos/${codigo}/simular-pagamento`)).status).toBe(200);
  return codigo;
}

beforeAll(async () => {
  ctx = await novoContexto();
  const produto = async (dados: object) => {
    const r = await req(ctx.tokens.admin, 'POST', '/api/produtos', { vendidoOnline: true, ...dados });
    expect(r.status, r.texto).toBe(201);
    return r.corpo.id as string;
  };
  morango = await produto({ codigoCurto: 1, nome: 'Morango', unidade: 'BANDEJA', precoCentavos: 1200 });
  laranja = await produto({ codigoCurto: 2, nome: 'Laranja pera', unidade: 'KG', precoCentavos: 799 });
  const compra = await req(ctx.tokens.admin, 'POST', '/api/compras', {
    ocorridoEm: h('2026-11-01', '05:00'),
    itens: [
      { produtoId: morango, quantidadeMilesimos: 50_000 },
      { produtoId: laranja, quantidadeMilesimos: 50_000 },
    ],
  });
  expect(compra.status, compra.texto).toBe(201);
  atacadista = (await req(ctx.tokens.admin, 'POST', '/api/clientes', { nome: 'Restaurante Sabor', tipo: 'ATACADO' })).corpo.id;
  varejo = (await req(ctx.tokens.admin, 'POST', '/api/clientes', { nome: 'Dona Cida', tipo: 'VAREJO' })).corpo.id;

  // ---- balcão
  await vender(h('2026-11-01', '23:30'), [{ produtoId: morango, q: 1000, preco: 1200 }], [{ forma: 'PIX', valorCentavos: 1200 }]); // fora (01/11 local)
  await vender(h('2026-11-02', '09:00'), [{ produtoId: morango, q: 2000, preco: 1200 }], [{ forma: 'PIX', valorCentavos: 2400 }]);
  await vender(h('2026-11-04', '10:00'), [{ produtoId: laranja, q: 1500, preco: 799 }], [{ forma: 'DINHEIRO', valorCentavos: 1199, recebidoCentavos: 2000 }]);
  await vender(h('2026-11-04', '11:00'), [{ produtoId: morango, q: 1000, preco: 1200 }], [{ forma: 'FIADO', valorCentavos: 1200 }], varejo);
  const cancelada = await vender(h('2026-11-04', '12:00'), [{ produtoId: morango, q: 1000, preco: 1200 }], [{ forma: 'PIX', valorCentavos: 1200 }]);
  expect((await req(ctx.tokens.admin, 'POST', `/api/vendas/${cancelada}/cancelar`, { motivo: 'cliente desistiu' })).status).toBe(200);
  // 23h50 do dia 05 no fuso da loja = 02h50 UTC do dia 06: conta no dia 05 (T-REL-02).
  await vender(h('2026-11-05', '23:50'), [{ produtoId: morango, q: 1000, preco: 1200 }], [{ forma: 'DINHEIRO', valorCentavos: 1200 }]);

  // ---- atacado (fiado)
  await lancar(atacadista, { tipo: 'SALDO_INICIAL', valorCentavos: 10_000, ocorridoEm: h('2026-11-02', '07:00') }); // dívida antiga: não é venda
  await lancar(atacadista, { tipo: 'DEBITO', valorCentavos: 50_000, ocorridoEm: h('2026-11-02', '08:00') });
  const d2 = await lancar(atacadista, { tipo: 'DEBITO', valorCentavos: 30_000, ocorridoEm: h('2026-11-03', '08:00') });
  await lancar(atacadista, { tipo: 'ESTORNO_DEBITO', valorCentavos: 5_000, estornaId: d2, ocorridoEm: h('2026-11-03', '15:00') });
  const d3 = await lancar(atacadista, { tipo: 'DEBITO', valorCentavos: 8_000, ocorridoEm: h('2026-11-03', '09:00') });
  await lancar(atacadista, { tipo: 'ESTORNO_DEBITO', valorCentavos: 8_000, estornaId: d3, ocorridoEm: h('2026-11-03', '16:00') });
  await lancar(atacadista, { tipo: 'PAGAMENTO', valorCentavos: 20_000, formaPagamento: 'PIX', ocorridoEm: h('2026-11-04', '17:00') });

  // ---- site: 1 pago (vale), 1 aguardando (não vale), 1 pago e depois cancelado (não vale)
  const pago = await pedidoSite(
    [
      { produtoId: laranja, quantidadeMilesimos: 2000 },
      { produtoId: morango, quantidadeMilesimos: 1000 },
    ],
    'PIX',
    true,
  );
  await pedidoSite([{ produtoId: morango, quantidadeMilesimos: 3000 }], 'CARTAO', false);
  const cancelado = await pedidoSite([{ produtoId: morango, quantidadeMilesimos: 2000 }], 'CARTAO', true);
  const c = await req(ctx.tokens.admin, 'POST', `/api/pedidos/${cancelado}/status`, { status: 'CANCELADO', motivo: 'cliente desistiu' });
  expect(c.status, c.texto).toBe(200);
  // Os pedidos do site só são criados "agora": o teste leva o pagamento para o passado direto no banco.
  await ctx.banco.query(`UPDATE pedido_online SET criado_em = $2, pago_em = $2 WHERE id = $1`, [pago, h('2026-11-04', '15:00')]);
  await ctx.banco.query(`UPDATE pedido_online SET criado_em = $2, pago_em = $2 WHERE id = $1`, [cancelado, h('2026-11-04', '16:00')]);
}, 60_000); // monta muitos dados; com a suíte toda em paralelo passa dos 10 s padrão

afterAll(async () => {
  await ctx?.fechar();
});

describe('GET /api/relatorios/vendas', () => {
  it('resumo por canal: balcão sem canceladas, atacado sem saldo inicial e com estornos, site só pago', async () => {
    const r = await req(ctx.tokens.admin, 'GET', `/api/relatorios/vendas?${PERIODO}`);
    expect(r.status, r.texto).toBe(200);
    expect(r.corpo.periodo).toEqual({ de: '2026-11-02', ate: '2026-11-05', dias: 4 });
    const { canais, geral } = r.corpo.resumo;
    expect(canais.BALCAO).toMatchObject({ totalCentavos: 5999, quantidade: 4, ticketMedioCentavos: 1500 });
    expect(canais.ATACADO).toMatchObject({ totalCentavos: 75_000, quantidade: 2, ticketMedioCentavos: 37_500 });
    expect(canais.SITE).toMatchObject({ totalCentavos: 2798, quantidade: 1, ticketMedioCentavos: 2798 });
    expect(geral).toMatchObject({ totalCentavos: 83_797, quantidade: 7 });
  });

  it('por dia: série completa no fuso da loja, com zero nos dias sem venda', async () => {
    const r = await req(ctx.tokens.admin, 'GET', `/api/relatorios/vendas?${PERIODO}`);
    expect(r.corpo.porDia).toEqual([
      { data: '2026-11-02', totalCentavos: 52_400, quantidade: 2, porCanal: { BALCAO: 2400, ATACADO: 50_000, SITE: 0 } },
      { data: '2026-11-03', totalCentavos: 25_000, quantidade: 1, porCanal: { BALCAO: 0, ATACADO: 25_000, SITE: 0 } },
      { data: '2026-11-04', totalCentavos: 5197, quantidade: 3, porCanal: { BALCAO: 2399, ATACADO: 0, SITE: 2798 } },
      { data: '2026-11-05', totalCentavos: 1200, quantidade: 1, porCanal: { BALCAO: 1200, ATACADO: 0, SITE: 0 } },
    ]);
  });

  it('formas de pagamento, recebimentos do fiado e cancelados à parte', async () => {
    const r = await req(ctx.tokens.admin, 'GET', `/api/relatorios/vendas?${PERIODO}`);
    expect(r.corpo.formasPagamento.balcao).toEqual({ DINHEIRO: 2399, PIX: 2400, CARTAO_DEBITO: 0, CARTAO_CREDITO: 0, FIADO: 1200 });
    expect(r.corpo.formasPagamento.site).toEqual({ PIX: 2798, CARTAO: 0 });
    expect(r.corpo.recebimentosFiado).toEqual({ totalCentavos: 20_000, quantidade: 1, porForma: [{ forma: 'PIX', valorCentavos: 20_000 }] });
    expect(r.corpo.cancelados).toEqual({
      balcao: { quantidade: 1, totalCentavos: 1200 },
      site: { quantidade: 1, totalCentavos: 2400 },
    });
    expect(r.corpo.taxaEntregaSiteCentavos).toBe(0);
  });

  it('sem período: do dia 1º do mês até hoje', async () => {
    const hoje = dataLocal(new Date());
    const r = await req(ctx.tokens.consulta, 'GET', '/api/relatorios/vendas');
    expect(r.status).toBe(200);
    expect(r.corpo.periodo.de).toBe(`${hoje.slice(0, 8)}01`);
    expect(r.corpo.periodo.ate).toBe(hoje);
  });

  it('período sem vendas: tudo zero, série preenchida', async () => {
    const r = await req(ctx.tokens.admin, 'GET', '/api/relatorios/vendas?de=2026-10-01&ate=2026-10-03');
    expect(r.corpo.resumo.geral).toMatchObject({ totalCentavos: 0, quantidade: 0, ticketMedioCentavos: 0 });
    expect(r.corpo.porDia).toHaveLength(3);
  });

  it('valida o período (400)', async () => {
    for (const q of ['de=2026-11-05&ate=2026-11-02', 'de=2024-01-01&ate=2026-11-05', 'de=05/11/2026&ate=2026-11-06', 'de=2026-02-30&ate=2026-03-02']) {
      const r = await req(ctx.tokens.admin, 'GET', `/api/relatorios/vendas?${q}`);
      expect(r.status, q).toBe(400);
    }
  });
});

describe('GET /api/relatorios/produtos', () => {
  it('quantidade e valor por produto e canal, respeitando a unidade', async () => {
    const r = await req(ctx.tokens.admin, 'GET', `/api/relatorios/produtos?${PERIODO}`);
    expect(r.status, r.texto).toBe(200);
    expect(r.corpo.produtos).toEqual([
      expect.objectContaining({
        produtoId: morango,
        nome: 'Morango',
        unidade: 'BANDEJA',
        codigo: 1,
        quantidadeMilesimos: 5000,
        valorCentavos: 6000,
        porCanal: {
          BALCAO: { quantidadeMilesimos: 4000, valorCentavos: 4800 },
          ATACADO: { quantidadeMilesimos: 0, valorCentavos: 0 },
          SITE: { quantidadeMilesimos: 1000, valorCentavos: 1200 },
        },
      }),
      expect.objectContaining({ produtoId: laranja, unidade: 'KG', quantidadeMilesimos: 3500, valorCentavos: 2797 }),
    ]);
    expect(r.corpo.maisVendidos.porValor.map((p: any) => p.nome)).toEqual(['Morango', 'Laranja pera']);
    expect(r.corpo.maisVendidos.porQuantidade.map((g: any) => g.unidade)).toEqual(['KG', 'BANDEJA']);
  });

  it('filtra por canal e ordena por nome', async () => {
    const r = await req(ctx.tokens.admin, 'GET', `/api/relatorios/produtos?${PERIODO}&canal=SITE&ordem=nome`);
    expect(r.corpo.canal).toBe('SITE');
    expect(r.corpo.produtos.map((p: any) => [p.nome, p.quantidadeMilesimos, p.valorCentavos])).toEqual([
      ['Laranja pera', 2000, 1598],
      ['Morango', 1000, 1200],
    ]);
    const atacado = await req(ctx.tokens.admin, 'GET', `/api/relatorios/produtos?${PERIODO}&canal=ATACADO`);
    expect(atacado.corpo.produtos).toEqual([]);
    expect((await req(ctx.tokens.admin, 'GET', `/api/relatorios/produtos?${PERIODO}&canal=LOJA`)).status).toBe(400);
  });
});

describe('CSV (Excel)', () => {
  it('por produto: UTF-8 com BOM, ";" e vírgula decimal, como anexo', async () => {
    const r = await req(ctx.tokens.admin, 'GET', `/api/relatorios/produtos.csv?${PERIODO}`);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(r.headers['content-disposition']).toBe('attachment; filename="vendas-por-produto-2026-11-02-a-2026-11-05.csv"');
    expect(r.texto.charCodeAt(0)).toBe(0xfeff);
    const linhas = r.texto.slice(1).split('\r\n');
    expect(linhas[1]).toBe('1;Morango;bdj;4;48,00;1;12,00;5;60,00');
    expect(linhas[2]).toBe('2;Laranja pera;kg;1,500;11,99;2,000;15,98;3,500;27,97');
  });

  it('por dia', async () => {
    const r = await req(ctx.tokens.admin, 'GET', `/api/relatorios/dias.csv?${PERIODO}`);
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toBe('attachment; filename="vendas-por-dia-2026-11-02-a-2026-11-05.csv"');
    const linhas = r.texto.slice(1).split('\r\n');
    expect(linhas[1]).toBe('02/11/2026;24,00;500,00;0,00;524,00;2');
    expect(linhas[5]).toBe('Total;59,99;750,00;27,98;837,97;7');
  });
});

describe('GET /api/relatorios/fiado', () => {
  it('total a receber hoje e quem deve mais', async () => {
    const r = await req(ctx.tokens.admin, 'GET', '/api/relatorios/fiado');
    expect(r.status, r.texto).toBe(200);
    expect(r.corpo.totalAReceberCentavos).toBe(66_200);
    expect(r.corpo.clientesDevendo).toBe(2);
    expect(r.corpo.maiores.map((m: any) => [m.nome, m.saldoCentavos])).toEqual([
      ['Restaurante Sabor', 65_000],
      ['Dona Cida', 1200],
    ]);
    expect(r.corpo.maiores[0].clienteId).toBe(atacadista);
  });
});

describe('permissões', () => {
  const rotas = [
    `/api/relatorios/vendas?${PERIODO}`,
    `/api/relatorios/produtos?${PERIODO}`,
    `/api/relatorios/produtos.csv?${PERIODO}`,
    `/api/relatorios/dias.csv?${PERIODO}`,
    '/api/relatorios/fiado',
  ];

  it('OPERADOR não vê relatórios (403); sem login, 401', async () => {
    for (const url of rotas) {
      expect((await req(ctx.tokens.operador, 'GET', url)).status, url).toBe(403);
      expect((await req(null, 'GET', url)).status, url).toBe(401);
    }
  });

  it('CONSULTA vê', async () => {
    for (const url of rotas) expect((await req(ctx.tokens.consulta, 'GET', url)).status, url).toBe(200);
  });
});
