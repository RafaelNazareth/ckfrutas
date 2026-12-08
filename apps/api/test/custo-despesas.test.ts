import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comToken, novoContexto, type Contexto } from './ajuda.ts';

/**
 * Indicadores (comparação, à vista × fiado), margem por produto (IF-24), despesas (IF-25) e resultado do período.
 * Datas SEMPRE no passado. Período: 02/11/2026 a 05/11/2026 (fuso da loja).
 */

let ctx: Contexto;
const dispositivoId = randomUUID();
let sequencia = 0;
let laranja: string; // kg
let morango: string; // bandeja
let banana: string; // kg, comprada sem custo
let varejo: string;
let atacadista: string;
let despesaEmbalagem: string;

const PERIODO = 'de=2026-11-02&ate=2026-11-05';
const h = (data: string, hora: string) => `${data}T${hora}:00-03:00`;

async function req(token: string | null, method: 'GET' | 'POST', url: string, payload?: unknown) {
  const r = await ctx.app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload: payload as object }),
    headers: token ? comToken(token) : {},
  });
  let corpo: any = null;
  try {
    corpo = r.body ? r.json() : null;
  } catch {
    corpo = null;
  }
  return { status: r.statusCode, corpo, texto: r.body, headers: r.headers };
}

async function vender(criadaEm: string, itens: { produtoId: string; q: number; preco: number }[], pagamentos: { forma: string; valorCentavos: number }[], clienteId?: string) {
  sequencia += 1;
  const id = randomUUID();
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
        totalCentavos: pagamentos.reduce((s, p) => s + p.valorCentavos, 0),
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

async function despesa(corpo: Record<string, unknown>) {
  const r = await req(ctx.tokens.admin, 'POST', '/api/despesas', corpo);
  expect(r.status, r.texto).toBe(201);
  return r.corpo.id as string;
}

beforeAll(async () => {
  ctx = await novoContexto();
  const produto = async (dados: object) => {
    const r = await req(ctx.tokens.admin, 'POST', '/api/produtos', dados);
    expect(r.status, r.texto).toBe(201);
    return r.corpo.id as string;
  };
  laranja = await produto({ codigoCurto: 1, nome: 'Laranja pera', unidade: 'KG', precoCentavos: 799 });
  morango = await produto({ codigoCurto: 2, nome: 'Morango', unidade: 'BANDEJA', precoCentavos: 1200 });
  banana = await produto({ codigoCurto: 3, nome: 'Banana prata', unidade: 'KG', precoCentavos: 500 });
  const compra = async (ocorridoEm: string, itens: object[]) => {
    const r = await req(ctx.tokens.admin, 'POST', '/api/compras', { ocorridoEm, itens });
    expect(r.status, r.texto).toBe(201);
  };
  await compra(h('2026-11-01', '05:00'), [
    { produtoId: laranja, quantidadeMilesimos: 10_000, custoUnitarioCentavos: 300 },
    { produtoId: morango, quantidadeMilesimos: 20_000, custoUnitarioCentavos: 600 },
    { produtoId: banana, quantidadeMilesimos: 10_000 },
  ]);
  await compra(h('2026-11-03', '05:00'), [{ produtoId: laranja, quantidadeMilesimos: 30_000, custoUnitarioCentavos: 500 }]);
  // Depois do período: não entra na média de custo do relatório até 05/11.
  await compra(h('2026-11-10', '05:00'), [{ produtoId: laranja, quantidadeMilesimos: 10_000, custoUnitarioCentavos: 10_000 }]);

  varejo = (await req(ctx.tokens.admin, 'POST', '/api/clientes', { nome: 'Dona Cida', tipo: 'VAREJO' })).corpo.id;
  atacadista = (await req(ctx.tokens.admin, 'POST', '/api/clientes', { nome: 'Restaurante Sabor', tipo: 'ATACADO' })).corpo.id;

  // período anterior (29/10 a 01/11): uma venda
  await vender(h('2026-11-01', '10:00'), [{ produtoId: morango, q: 1000, preco: 1200 }], [{ forma: 'PIX', valorCentavos: 1200 }]);
  // período
  await vender(h('2026-11-02', '09:00'), [{ produtoId: laranja, q: 2000, preco: 799 }], [{ forma: 'PIX', valorCentavos: 1598 }]);
  await vender(h('2026-11-03', '09:00'), [{ produtoId: morango, q: 3000, preco: 1200 }], [{ forma: 'FIADO', valorCentavos: 3600 }], varejo);
  await vender(h('2026-11-04', '09:00'), [{ produtoId: banana, q: 1000, preco: 500 }], [{ forma: 'DINHEIRO', valorCentavos: 500 }]);
  const cancelada = await vender(h('2026-11-04', '10:00'), [{ produtoId: morango, q: 1000, preco: 1200 }], [{ forma: 'PIX', valorCentavos: 1200 }]);
  expect((await req(ctx.tokens.admin, 'POST', `/api/vendas/${cancelada}/cancelar`, { motivo: 'cliente desistiu' })).status).toBe(200);
  const entrega = await lancar(atacadista, { tipo: 'DEBITO', valorCentavos: 10_000, ocorridoEm: h('2026-11-02', '08:00') });
  await lancar(atacadista, { tipo: 'ESTORNO_DEBITO', valorCentavos: 2_000, estornaId: entrega, ocorridoEm: h('2026-11-02', '15:00') });

  await despesa({ data: '2026-11-03', descricao: 'Aluguel de novembro', categoria: 'aluguel', valorCentavos: 50_000, formaPagamento: 'PIX' });
  await despesa({ data: '2026-11-04', descricao: 'Diesel do caminhão', categoria: 'Combustível', valorCentavos: 3_000, formaPagamento: 'DINHEIRO' });
  despesaEmbalagem = await despesa({ data: '2026-11-05', descricao: 'Sacolas', categoria: 'Embalagens', valorCentavos: 1_000, formaPagamento: 'DINHEIRO' });
  await despesa({ data: '2026-11-10', descricao: 'Fora do período', categoria: 'Outras', valorCentavos: 999, formaPagamento: 'OUTRA' });
}, 60_000);

afterAll(async () => {
  await ctx?.fechar();
});

describe('indicadores em /api/relatorios/vendas', () => {
  it('à vista × fiado: balcão pela forma, atacado sempre fiado', async () => {
    const r = await req(ctx.tokens.admin, 'GET', `/api/relatorios/vendas?${PERIODO}`);
    expect(r.status, r.texto).toBe(200);
    expect(r.corpo.aVistaFiado).toEqual({ aVistaCentavos: 2098, fiadoCentavos: 11_600, fracaoFiado: 11_600 / 13_698 });
  });

  it('período anterior do mesmo tamanho, para comparar', async () => {
    const r = await req(ctx.tokens.admin, 'GET', `/api/relatorios/vendas?${PERIODO}`);
    expect(r.corpo.anterior.periodo).toEqual({ de: '2026-10-29', ate: '2026-11-01' });
    expect(r.corpo.anterior.resumo.geral).toMatchObject({ totalCentavos: 1200, quantidade: 1 });
    expect(r.corpo.anterior.aVistaFiado.aVistaCentavos).toBe(1200);
  });

  it('aceita 3 meses (e até 400 dias)', async () => {
    const r = await req(ctx.tokens.consulta, 'GET', '/api/relatorios/vendas?de=2026-08-01&ate=2026-11-05');
    expect(r.status, r.texto).toBe(200);
    expect(r.corpo.periodo.dias).toBe(97);
  });
});

describe('despesas (IF-25)', () => {
  it('lista do período com total, por categoria e categoria da lista normalizada', async () => {
    const r = await req(ctx.tokens.consulta, 'GET', `/api/despesas?${PERIODO}`);
    expect(r.status, r.texto).toBe(200);
    expect(r.corpo.despesas.map((d: any) => d.descricao)).toEqual(['Sacolas', 'Diesel do caminhão', 'Aluguel de novembro']);
    expect(r.corpo.despesas[2]).toMatchObject({ categoria: 'Aluguel', valorCentavos: 50_000, formaPagamento: 'PIX', data: '2026-11-03', estornada: false, usuarioNome: 'Ketlyn' });
    expect(r.corpo.totalCentavos).toBe(54_000);
  });

  it('recusa data no futuro, valor zero e forma desconhecida (400)', async () => {
    const base = { descricao: 'X', categoria: 'Outras', valorCentavos: 100, formaPagamento: 'PIX' };
    expect((await req(ctx.tokens.admin, 'POST', '/api/despesas', { ...base, data: '2099-01-01' })).status).toBe(400);
    expect((await req(ctx.tokens.admin, 'POST', '/api/despesas', { ...base, valorCentavos: 0 })).status).toBe(400);
    expect((await req(ctx.tokens.admin, 'POST', '/api/despesas', { ...base, formaPagamento: 'VALE' })).status).toBe(400);
    expect((await req(ctx.tokens.admin, 'POST', '/api/despesas', { ...base, categoria: '  ' })).status).toBe(400);
  });

  it('só ADMIN lança e estorna; OPERADOR nem vê', async () => {
    const corpo = { descricao: 'X', categoria: 'Outras', valorCentavos: 100, formaPagamento: 'PIX' };
    expect((await req(ctx.tokens.operador, 'POST', '/api/despesas', corpo)).status).toBe(403);
    expect((await req(ctx.tokens.consulta, 'POST', '/api/despesas', corpo)).status).toBe(403);
    expect((await req(ctx.tokens.operador, 'GET', '/api/despesas')).status).toBe(403);
    expect((await req(ctx.tokens.consulta, 'POST', `/api/despesas/${despesaEmbalagem}/estornar`, { motivo: 'lançada em dobro' })).status).toBe(403);
    expect((await req(null, 'GET', '/api/despesas')).status).toBe(401);
  });

  it('estorno: não apaga, compensa; não estorna duas vezes', async () => {
    const e = await req(ctx.tokens.admin, 'POST', `/api/despesas/${despesaEmbalagem}/estornar`, { motivo: 'lançada em dobro' });
    expect(e.status, e.texto).toBe(201);
    const de_novo = await req(ctx.tokens.admin, 'POST', `/api/despesas/${despesaEmbalagem}/estornar`, { motivo: 'de novo' });
    expect(de_novo.status).toBe(400);
    const sem_motivo = await req(ctx.tokens.admin, 'POST', `/api/despesas/${randomUUID()}/estornar`, { motivo: 'não existe' });
    expect(sem_motivo.status).toBe(404);

    const r = await req(ctx.tokens.admin, 'GET', `/api/despesas?${PERIODO}`);
    const sacolas = r.corpo.despesas.find((d: any) => d.descricao === 'Sacolas');
    expect(sacolas).toMatchObject({ estornada: true, motivoEstorno: 'lançada em dobro', valorCentavos: 1000 });
    expect(r.corpo.totalCentavos).toBe(53_000);
    expect(r.corpo.porCategoria).toEqual([
      { categoria: 'Aluguel', valorCentavos: 50_000 },
      { categoria: 'Combustível', valorCentavos: 3_000 },
    ]);
    const [linha] = await ctx.banco.query<{ n: unknown }>('SELECT count(*) AS n FROM despesa');
    expect(Number(linha?.n)).toBe(5); // 4 despesas + 1 estorno: nada apagado
  });
});

describe('margem por produto (IF-24)', () => {
  it('custo médio ponderado até o fim do período; sem custo fora do total', async () => {
    const r = await req(ctx.tokens.consulta, 'GET', `/api/relatorios/margem?${PERIODO}`);
    expect(r.status, r.texto).toBe(200);
    const porNome = Object.fromEntries(r.corpo.produtos.map((p: any) => [p.nome, p]));
    expect(porNome['Laranja pera']).toMatchObject({
      quantidadeMilesimos: 2000,
      receitaCentavos: 1598,
      custoMedioUnitarioCentavos: 450,
      custoEstimadoCentavos: 900,
      lucroBrutoCentavos: 698,
    });
    expect(porNome['Morango']).toMatchObject({ receitaCentavos: 3600, custoEstimadoCentavos: 1800, lucroBrutoCentavos: 1800 });
    expect(porNome['Banana prata']).toMatchObject({ semCusto: true, receitaCentavos: 500, custoEstimadoCentavos: null });
    expect(r.corpo.totais).toMatchObject({
      receitaCentavos: 5698,
      receitaComCustoCentavos: 5198,
      custoEstimadoCentavos: 2700,
      lucroBrutoCentavos: 2498,
      produtosSemCusto: 1,
    });
  });

  it('CSV com "sem custo"', async () => {
    const r = await req(ctx.tokens.admin, 'GET', `/api/relatorios/margem.csv?${PERIODO}`);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv');
    expect(r.headers['content-disposition']).toContain('margem-por-produto-2026-11-02-a-2026-11-05.csv');
    expect(r.texto).toContain('Banana prata;kg;1,000;5,00;sem custo');
  });

  it('OPERADOR não vê custo nem margem (403)', async () => {
    expect((await req(ctx.tokens.operador, 'GET', `/api/relatorios/margem?${PERIODO}`)).status).toBe(403);
    expect((await req(ctx.tokens.operador, 'GET', `/api/relatorios/margem.csv?${PERIODO}`)).status).toBe(403);
  });
});

describe('resultado do período', () => {
  it('vendas − devoluções/cancelamentos − custo − despesas', async () => {
    const r = await req(ctx.tokens.consulta, 'GET', `/api/relatorios/resultado?${PERIODO}`);
    expect(r.status, r.texto).toBe(200);
    expect(r.corpo.resultado).toMatchObject({
      vendasBrutasCentavos: 16_898,
      devolucoesCentavos: 3_200,
      vendasLiquidasCentavos: 13_698,
      custoMercadoriasCentavos: 2_700,
      despesasCentavos: 53_000,
      resultadoCentavos: 13_698 - 2_700 - 53_000,
    });
    expect(r.corpo.detalhes.vendasPorCanal).toEqual({ BALCAO: 6898, ATACADO: 10_000, SITE: 0 });
    expect(r.corpo.detalhes.devolucoes).toEqual({ balcaoCanceladas: 1200, balcaoDevolucoes: 0, atacadoEstornos: 2000, siteCancelados: 0 });
    expect(r.corpo.detalhes.receitaSemCustoCentavos).toBe(500);
    expect(r.corpo.detalhes.atacadoSemCustoCentavos).toBe(8000);
    expect(r.corpo.detalhes.comprasNoPeriodoCentavos).toBe(15_000);
    // Vendas líquidas batem com o total do relatório de vendas.
    const v = await req(ctx.tokens.consulta, 'GET', `/api/relatorios/vendas?${PERIODO}`);
    expect(r.corpo.resultado.vendasLiquidasCentavos).toBe(v.corpo.resumo.geral.totalCentavos);
  });

  it('CSV', async () => {
    const r = await req(ctx.tokens.admin, 'GET', `/api/relatorios/resultado.csv?${PERIODO}`);
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toContain('resultado-2026-11-02-a-2026-11-05.csv');
    expect(r.texto).toContain('Resultado;-420,02');
    expect(r.texto).toContain('Aluguel;500,00');
  });

  it('OPERADOR não vê (403)', async () => {
    expect((await req(ctx.tokens.operador, 'GET', `/api/relatorios/resultado?${PERIODO}`)).status).toBe(403);
  });
});
