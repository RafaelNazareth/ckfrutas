import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  agregarProdutos,
  CANAIS_RELATORIO,
  csvDias,
  csvMargem,
  csvProdutos,
  csvResultado,
  custoMedioDeSomas,
  dataLocal,
  montarMargem,
  montarResultado,
  periodoAnterior,
  separarAVistaFiado,
  FORMAS_PAGAMENTO,
  FUSO_LOJA,
  maisVendidos,
  montarResumo,
  ORDENS_PRODUTOS,
  ordenarProdutos,
  periodoPadrao,
  serieDiaria,
  validarPeriodo,
  type CanalRelatorio,
  type FormaPagamento,
  type LinhaDiaCanal,
  type LinhaProdutoVendido,
  type PeriodoRelatorio,
  type TotalCanal,
} from '@frutas/dominio';
import { exigir, validar } from '../http.ts';
import { iso, num, type Executor } from '../banco.ts';
import { SQL_SALDO } from './fiado.ts';
import { despesasPorCategoria } from './despesas.ts';

/**
 * Relatórios de vendas (bloco 6 da Fase 1; doc 22). Só leitura; permissão `consulta.relatorios` (ADMIN e CONSULTA).
 *
 * De onde vem cada canal (PROVISÓRIO, Q-024/Q-025 — ver docs/analise/22_RELATORIOS.md):
 *  - BALCÃO: `venda` CONCLUÍDA, na data em que ocorreu no caixa (criada_em, fuso da loja; T-REL-02). Venda fiada no
 *    balcão entra aqui, na data da compra (RN-REL-02), com a forma "Fiado".
 *  - ATACADO: entregas lançadas no fiado (`lancamento_fiado` DÉBITO sem venda ligada), menos os estornos de cada
 *    entrega (devolução). Saldo inicial do caderno não é venda. Débito ligado a venda do balcão não entra (já está
 *    no balcão).
 *  - SITE: `pedido_online` pago e não cancelado, na data do pagamento (RN-REL-04). Total inclui a taxa de entrega.
 *  Cancelados (balcão) e pedidos cancelados/expirados/aguardando (site) não entram nos totais (RN-REL-03).
 */

const STATUS_SITE_PAGO = `('PAGO','SEPARANDO','A_CAMINHO','PRONTO_RETIRADA','ENTREGUE')`;
const CANAL_DA_VENDA: Record<string, CanalRelatorio> = { BALCAO: 'BALCAO', ATACADO: 'ATACADO', ONLINE: 'SITE' };

const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const esquemaPeriodo = z.object({ de: data.optional(), ate: data.optional() });

/** Lê `de`/`ate` (padrão: mês atual até hoje) e valida (ErroValorInvalido → 400). */
function lerPeriodo(query: unknown): PeriodoRelatorio & { dias: number } {
  const q = validar(esquemaPeriodo, query);
  const ate = q.ate ?? dataLocal(new Date());
  const p = { de: q.de ?? periodoPadrao(ate).de, ate };
  return { ...p, dias: validarPeriodo(p) };
}

/** Filtro de instante dentro do período ($1 = de, $2 = ate, $3 = fuso), usando o índice da coluna. */
const noPeriodo = (coluna: string) =>
  `${coluna} >= ($1::date::timestamp AT TIME ZONE $3) AND ${coluna} < (($2::date + 1)::timestamp AT TIME ZONE $3)`;
const diaLocal = (coluna: string) => `to_char(${coluna} AT TIME ZONE $3, 'YYYY-MM-DD')`;
const params = (p: PeriodoRelatorio) => [p.de, p.ate, FUSO_LOJA];

/** Entregas do atacado com o valor líquido de estornos (só as que sobraram com valor). */
const SQL_ENTREGAS_ATACADO = `
  SELECT l.ocorrido_em,
         l.valor_centavos - coalesce((SELECT sum(e.valor_centavos) FROM lancamento_fiado e
                                       WHERE e.estorna_id = l.id AND e.tipo = 'ESTORNO_DEBITO'), 0) AS liquido
    FROM lancamento_fiado l
   WHERE l.tipo = 'DEBITO' AND l.venda_id IS NULL AND ${noPeriodo('l.ocorrido_em')}`;

async function vendasPorDia(db: Executor, p: PeriodoRelatorio): Promise<LinhaDiaCanal[]> {
  const linhas = await db.query<{ data: string; canal: string; quantidade: unknown; total: unknown }>(
    `SELECT ${diaLocal('v.criada_em')} AS data, v.canal, count(*) AS quantidade, sum(v.total_centavos) AS total
       FROM venda v
      WHERE v.status = 'CONCLUIDA' AND ${noPeriodo('v.criada_em')}
      GROUP BY 1, 2
     UNION ALL
     SELECT ${diaLocal('dv.criada_em')}, v.canal, 0, -sum(dv.valor_centavos)
       FROM devolucao_venda dv JOIN venda v ON v.id = dv.venda_id
      WHERE v.status = 'CONCLUIDA' AND ${noPeriodo('dv.criada_em')}
      GROUP BY 1, 2
     UNION ALL
     SELECT ${diaLocal('d.ocorrido_em')}, 'ATACADO', count(*), sum(d.liquido)
       FROM (${SQL_ENTREGAS_ATACADO}) d
      WHERE d.liquido > 0
      GROUP BY 1
     UNION ALL
     SELECT ${diaLocal('o.pago_em')}, 'ONLINE', count(*), sum(o.total_centavos)
       FROM pedido_online o
      WHERE o.status IN ${STATUS_SITE_PAGO} AND o.pago_em IS NOT NULL AND ${noPeriodo('o.pago_em')}
      GROUP BY 1`,
    params(p),
  );
  return linhas.map((l) => ({
    data: l.data,
    canal: CANAL_DA_VENDA[l.canal] ?? 'BALCAO',
    quantidade: num(l.quantidade),
    totalCentavos: num(l.total),
  }));
}

async function produtosVendidos(db: Executor, p: PeriodoRelatorio): Promise<LinhaProdutoVendido[]> {
  const linhas = await db.query<{
    produto_id: string;
    codigo: unknown;
    nome: string;
    unidade: string;
    canal: string;
    quantidade: unknown;
    valor: unknown;
  }>(
    `SELECT x.produto_id, pr.codigo_curto AS codigo, pr.nome, x.unidade, x.canal,
            sum(x.quantidade) AS quantidade, sum(x.valor) AS valor
       FROM (
         SELECT i.produto_id, i.unidade_snapshot AS unidade, v.canal, i.quantidade_milesimos AS quantidade, i.subtotal_centavos AS valor
           FROM item_venda i JOIN venda v ON v.id = i.venda_id
          WHERE v.status = 'CONCLUIDA' AND ${noPeriodo('v.criada_em')}
         UNION ALL
         SELECT xd.produto_id, i.unidade_snapshot, v.canal, -xd.quantidade_milesimos, -xd.valor_bruto_centavos
           FROM item_devolucao xd
           JOIN item_venda i ON i.id = xd.item_venda_id
           JOIN devolucao_venda dv ON dv.id = xd.devolucao_id
           JOIN venda v ON v.id = dv.venda_id
          WHERE v.status = 'CONCLUIDA' AND ${noPeriodo('dv.criada_em')}
         UNION ALL
         SELECT i.produto_id, i.unidade_snapshot, 'ONLINE', i.quantidade_milesimos, i.subtotal_centavos
           FROM item_pedido_online i JOIN pedido_online o ON o.id = i.pedido_id
          WHERE o.status IN ${STATUS_SITE_PAGO} AND o.pago_em IS NOT NULL AND ${noPeriodo('o.pago_em')}
       ) x
       JOIN produto pr ON pr.id = x.produto_id
      GROUP BY x.produto_id, pr.codigo_curto, pr.nome, x.unidade, x.canal`,
    params(p),
  );
  return linhas.map((l) => ({
    produtoId: l.produto_id,
    codigo: l.codigo === null ? null : num(l.codigo),
    nome: l.nome,
    unidade: l.unidade,
    canal: CANAL_DA_VENDA[l.canal] ?? 'BALCAO',
    quantidadeMilesimos: num(l.quantidade),
    valorCentavos: num(l.valor),
  }));
}

const esquemaProdutos = esquemaPeriodo.extend({
  canal: z.enum(CANAIS_RELATORIO).optional(),
  ordem: z.enum(ORDENS_PRODUTOS).optional(),
  limite: z.coerce.number().int().min(1).max(50).optional(),
});

async function relatorioProdutos(db: Executor, query: unknown) {
  const periodo = lerPeriodo(query);
  const q = validar(esquemaProdutos, query);
  const lista = agregarProdutos(await produtosVendidos(db, periodo), q.canal);
  return {
    periodo,
    canal: q.canal ?? null,
    ordem: q.ordem ?? 'valor',
    produtos: ordenarProdutos(lista, q.ordem ?? 'valor'),
    maisVendidos: maisVendidos(lista, q.limite ?? 5),
  };
}

function totaisPorCanal(linhas: readonly LinhaDiaCanal[]): Partial<Record<CanalRelatorio, TotalCanal>> {
  const totais: Partial<Record<CanalRelatorio, TotalCanal>> = {};
  for (const l of linhas) {
    const t = (totais[l.canal] ??= { totalCentavos: 0, quantidade: 0 });
    t.totalCentavos += l.totalCentavos;
    t.quantidade += l.quantidade;
  }
  return totais;
}

/** Vendas do balcão (concluídas) por forma de pagamento. */
async function formasDoBalcao(db: Executor, p: PeriodoRelatorio): Promise<Record<FormaPagamento, number>> {
  // Devoluções parciais (Q-015) descontam da forma original, na data em que foram feitas.
  const linhas = await db.query<{ forma: FormaPagamento; valor: unknown }>(
    `SELECT f.forma, sum(f.valor) AS valor
       FROM (SELECT pg.forma, pg.valor_centavos AS valor
               FROM pagamento_venda pg JOIN venda v ON v.id = pg.venda_id
              WHERE v.status = 'CONCLUIDA' AND v.canal = 'BALCAO' AND ${noPeriodo('v.criada_em')}
             UNION ALL
             SELECT pd.forma, -pd.valor_centavos
               FROM pagamento_devolucao pd
               JOIN devolucao_venda dv ON dv.id = pd.devolucao_id
               JOIN venda v ON v.id = dv.venda_id
              WHERE v.status = 'CONCLUIDA' AND v.canal = 'BALCAO' AND ${noPeriodo('dv.criada_em')}) f
      GROUP BY f.forma`,
    params(p),
  );
  const balcao = Object.fromEntries(FORMAS_PAGAMENTO.map((f) => [f, 0])) as Record<FormaPagamento, number>;
  for (const f of linhas) balcao[f.forma] = num(f.valor);
  return balcao;
}

/** À vista × fiado: balcão pelas formas de pagamento, site à vista, atacado fiado (dominio/relatorios.ts). */
function aVistaFiadoDe(totais: Partial<Record<CanalRelatorio, TotalCanal>>, balcao: Record<FormaPagamento, number>) {
  return separarAVistaFiado({
    balcao,
    siteCentavos: totais.SITE?.totalCentavos ?? 0,
    atacadoCentavos: totais.ATACADO?.totalCentavos ?? 0,
  });
}

// ---------------------------------------------------------------- margem e resultado (IF-24, IF-25)

/**
 * Custo médio ponderado de cada produto: entradas com custo do início até o fim do período (PROVISÓRIO, Q-032;
 * dominio/margem.ts). Usa o índice parcial da migração 012.
 */
async function custosMedios(db: Executor, p: PeriodoRelatorio): Promise<Map<string, number>> {
  const linhas = await db.query<{ produto_id: string; q: unknown; v: unknown }>(
    `SELECT m.produto_id, sum(m.delta_milesimos) AS q, sum(m.custo_unitario_centavos * m.delta_milesimos) AS v
       FROM movimentacao_estoque m
      WHERE m.tipo = 'ENTRADA' AND m.custo_unitario_centavos IS NOT NULL AND m.delta_milesimos > 0
        AND m.ocorrido_em < (($1::date + 1)::timestamp AT TIME ZONE $2)
      GROUP BY m.produto_id`,
    [p.ate, FUSO_LOJA],
  );
  const mapa = new Map<string, number>();
  for (const l of linhas) {
    const custo = custoMedioDeSomas(num(l.v), num(l.q));
    if (custo !== null) mapa.set(l.produto_id, custo);
  }
  return mapa;
}

async function margemDoPeriodo(db: Executor, periodo: PeriodoRelatorio) {
  return montarMargem(agregarProdutos(await produtosVendidos(db, periodo)), await custosMedios(db, periodo));
}

async function relatorioMargem(db: Executor, query: unknown) {
  const periodo = lerPeriodo(query);
  return { periodo, ...(await margemDoPeriodo(db, periodo)) };
}

/**
 * Resultado do período: vendas − devoluções/cancelamentos − custo das mercadorias − despesas (dominio/despesas.ts).
 * Vendas brutas = o que foi vendido antes de cancelar/devolver; vendas líquidas = total geral do relatório de vendas.
 * Custo das mercadorias = custo estimado do que tem produto (balcão e site); o atacado fica sem custo (doc 22).
 */
async function relatorioResultado(db: Executor, query: unknown) {
  const periodo = lerPeriodo(query);
  const p = params(periodo);
  const [balcao] = await db.query<{ bruto: unknown; cancelado: unknown }>(
    `SELECT coalesce(sum(total_centavos) FILTER (WHERE status IN ('CONCLUIDA','CANCELADA')), 0) AS bruto,
            coalesce(sum(total_centavos) FILTER (WHERE status = 'CANCELADA'), 0) AS cancelado
       FROM venda v WHERE ${noPeriodo('v.criada_em')}`,
    p,
  );
  // Entregas do atacado (como em SQL_ENTREGAS_ATACADO): valor lançado e quanto dele foi estornado (devolução).
  const [atacado] = await db.query<{ bruto: unknown; estornos: unknown }>(
    `SELECT coalesce(sum(x.valor), 0) AS bruto, coalesce(sum(x.estornado), 0) AS estornos
       FROM (SELECT l.valor_centavos AS valor,
                    coalesce((SELECT sum(e.valor_centavos) FROM lancamento_fiado e
                               WHERE e.estorna_id = l.id AND e.tipo = 'ESTORNO_DEBITO'), 0) AS estornado
               FROM lancamento_fiado l
              WHERE l.tipo = 'DEBITO' AND l.venda_id IS NULL AND ${noPeriodo('l.ocorrido_em')}) x`,
    p,
  );
  const [site] = await db.query<{ bruto: unknown; cancelado: unknown }>(
    `SELECT coalesce(sum(total_centavos), 0) AS bruto,
            coalesce(sum(total_centavos) FILTER (WHERE status = 'CANCELADO'), 0) AS cancelado
       FROM pedido_online o
      WHERE (o.status IN ${STATUS_SITE_PAGO} OR o.status = 'CANCELADO') AND o.pago_em IS NOT NULL AND ${noPeriodo('o.pago_em')}`,
    p,
  );
  // Devoluções parciais do balcão (Q-015), na data em que foram feitas (como no relatório de vendas).
  const [devParcial] = await db.query<{ total: unknown }>(
    `SELECT coalesce(sum(dv.valor_centavos), 0) AS total
       FROM devolucao_venda dv JOIN venda v ON v.id = dv.venda_id
      WHERE v.status = 'CONCLUIDA' AND ${noPeriodo('dv.criada_em')}`,
    p,
  );
  const [compras] = await db.query<{ total: unknown }>(
    `SELECT coalesce(sum(c.total_centavos), 0) AS total FROM compra c WHERE ${noPeriodo('c.ocorrido_em')}`,
    p,
  );
  const margem = await margemDoPeriodo(db, periodo);
  const porCategoria = await despesasPorCategoria(db, periodo);

  const vendasPorCanal = { BALCAO: num(balcao?.bruto), ATACADO: num(atacado?.bruto), SITE: num(site?.bruto) };
  const devolucoes = {
    balcaoCanceladas: num(balcao?.cancelado),
    balcaoDevolucoes: num(devParcial?.total),
    atacadoEstornos: num(atacado?.estornos),
    siteCancelados: num(site?.cancelado),
  };
  const resultado = montarResultado({
    vendasBrutasCentavos: vendasPorCanal.BALCAO + vendasPorCanal.ATACADO + vendasPorCanal.SITE,
    devolucoesCentavos: devolucoes.balcaoCanceladas + devolucoes.balcaoDevolucoes + devolucoes.atacadoEstornos + devolucoes.siteCancelados,
    custoMercadoriasCentavos: margem.totais.custoEstimadoCentavos,
    despesasCentavos: porCategoria.reduce((s, d) => s + d.valorCentavos, 0),
  });
  return {
    periodo,
    resultado,
    detalhes: {
      vendasPorCanal,
      devolucoes,
      /** Receita de produtos sem custo cadastrado: entra nas vendas, o custo não (o resultado sai maior que o real). */
      produtosSemCusto: margem.totais.produtosSemCusto,
      receitaSemCustoCentavos: margem.totais.receitaSemCustoCentavos,
      /** Atacado é lançado só pelo valor: sem custo por produto (o resultado sai maior que o real). */
      atacadoSemCustoCentavos: vendasPorCanal.ATACADO - devolucoes.atacadoEstornos,
      /** Só informativo (não entra na conta): soma das compras lançadas com custo no período. */
      comprasNoPeriodoCentavos: num(compras?.total),
      despesasPorCategoria: porCategoria,
    },
  };
}

function enviarCsv(reply: FastifyReply, nome: string, conteudo: string) {
  return reply
    .header('content-type', 'text/csv; charset=utf-8')
    .header('content-disposition', `attachment; filename="${nome}"`)
    .header('cache-control', 'no-store')
    .send(conteudo);
}

export async function rotasRelatorios(app: FastifyInstance): Promise<void> {
  const { banco } = app;

  /** Resumo por canal, série por dia, formas de pagamento, recebimentos do fiado e cancelados do período. */
  app.get('/api/relatorios/vendas', async (req) => {
    exigir(req, 'consulta.relatorios');
    const periodo = lerPeriodo(req.query);
    const p = params(periodo);

    const porDia = await vendasPorDia(banco, periodo);
    const totais = totaisPorCanal(porDia);
    const balcao = await formasDoBalcao(banco, periodo);

    // Comparação: mesmo número de dias, logo antes (PROVISÓRIO, Q-024; dominio/relatorios.ts).
    const pAnterior = periodoAnterior(periodo);
    const totaisAnterior = totaisPorCanal(await vendasPorDia(banco, pAnterior));
    const balcaoAnterior = await formasDoBalcao(banco, pAnterior);
    const [devBalcao] = await banco.query<{ quantidade: unknown; total: unknown }>(
      `SELECT count(*) AS quantidade, coalesce(sum(dv.valor_centavos), 0) AS total
         FROM devolucao_venda dv JOIN venda v ON v.id = dv.venda_id
        WHERE v.status = 'CONCLUIDA' AND v.canal = 'BALCAO' AND ${noPeriodo('dv.criada_em')}`,
      p,
    );

    const site = await banco.query<{ pagamento: 'PIX' | 'CARTAO'; valor: unknown; taxa: unknown }>(
      `SELECT o.pagamento, sum(o.total_centavos) AS valor, sum(o.taxa_entrega_centavos) AS taxa
         FROM pedido_online o
        WHERE o.status IN ${STATUS_SITE_PAGO} AND o.pago_em IS NOT NULL AND ${noPeriodo('o.pago_em')}
        GROUP BY o.pagamento`,
      p,
    );
    const formasSite = { PIX: 0, CARTAO: 0 };
    let taxaEntregaSiteCentavos = 0;
    for (const s of site) {
      formasSite[s.pagamento] = num(s.valor);
      taxaEntregaSiteCentavos += num(s.taxa);
    }

    // Recebimentos do fiado no período (pagamentos menos estornos de cada pagamento), por forma informada.
    const recebidos = await banco.query<{ forma: string | null; quantidade: unknown; valor: unknown }>(
      `SELECT r.forma, count(*) AS quantidade, sum(r.liquido) AS valor
         FROM (SELECT l.forma_pagamento AS forma,
                      l.valor_centavos - coalesce((SELECT sum(e.valor_centavos) FROM lancamento_fiado e
                                                    WHERE e.estorna_id = l.id AND e.tipo = 'ESTORNO_PAGAMENTO'), 0) AS liquido
                 FROM lancamento_fiado l
                WHERE l.tipo = 'PAGAMENTO' AND ${noPeriodo('l.ocorrido_em')}) r
        WHERE r.liquido > 0
        GROUP BY r.forma
        ORDER BY sum(r.liquido) DESC`,
      p,
    );

    const [cancBalcao] = await banco.query<{ quantidade: unknown; total: unknown; desconto: unknown }>(
      `SELECT count(*) FILTER (WHERE status = 'CANCELADA') AS quantidade,
              coalesce(sum(total_centavos) FILTER (WHERE status = 'CANCELADA'), 0) AS total,
              coalesce(sum(desconto_centavos) FILTER (WHERE status = 'CONCLUIDA'), 0) AS desconto
         FROM venda v WHERE ${noPeriodo('v.criada_em')}`,
      p,
    );
    const [cancSite] = await banco.query<{ quantidade: unknown; total: unknown }>(
      `SELECT count(*) AS quantidade, coalesce(sum(total_centavos), 0) AS total
         FROM pedido_online o WHERE o.status = 'CANCELADO' AND o.pago_em IS NOT NULL AND ${noPeriodo('o.pago_em')}`,
      p,
    );

    return {
      periodo,
      resumo: montarResumo(totais),
      porDia: serieDiaria(periodo, porDia),
      formasPagamento: { balcao, site: formasSite },
      recebimentosFiado: {
        totalCentavos: recebidos.reduce((s, r) => s + num(r.valor), 0),
        quantidade: recebidos.reduce((s, r) => s + num(r.quantidade), 0),
        porForma: recebidos.map((r) => ({ forma: r.forma, valorCentavos: num(r.valor) })),
      },
      cancelados: {
        balcao: { quantidade: num(cancBalcao?.quantidade), totalCentavos: num(cancBalcao?.total) },
        site: { quantidade: num(cancSite?.quantidade), totalCentavos: num(cancSite?.total) },
      },
      /** Desconto dado nas vendas do balcão (o valor por produto é antes desse desconto). */
      descontoBalcaoCentavos: num(cancBalcao?.desconto),
      taxaEntregaSiteCentavos,
      aVistaFiado: aVistaFiadoDe(totais, balcao),
      anterior: {
        periodo: pAnterior,
        resumo: montarResumo(totaisAnterior),
        aVistaFiado: aVistaFiadoDe(totaisAnterior, balcaoAnterior),
      },
      /** Devoluções parciais do balcão no período (Q-015): já descontadas do total, das formas e dos produtos. */
      devolucoes: { balcao: { quantidade: num(devBalcao?.quantidade), totalCentavos: num(devBalcao?.total) } },
    };
  });

  /** Quantidade e valor por produto (balcão e site; o atacado é lançado só pelo valor). */
  app.get('/api/relatorios/produtos', async (req) => {
    exigir(req, 'consulta.relatorios');
    return relatorioProdutos(banco, req.query);
  });

  app.get('/api/relatorios/produtos.csv', async (req, reply) => {
    exigir(req, 'consulta.relatorios');
    const r = await relatorioProdutos(banco, req.query);
    const sufixo = r.canal ? `-${r.canal.toLowerCase()}` : '';
    return enviarCsv(reply, `vendas-por-produto${sufixo}-${r.periodo.de}-a-${r.periodo.ate}.csv`, csvProdutos(r.produtos));
  });

  app.get('/api/relatorios/dias.csv', async (req, reply) => {
    exigir(req, 'consulta.relatorios');
    const periodo = lerPeriodo(req.query);
    const serie = serieDiaria(periodo, await vendasPorDia(banco, periodo));
    return enviarCsv(reply, `vendas-por-dia-${periodo.de}-a-${periodo.ate}.csv`, csvDias(serie));
  });

  /** Margem por produto: vendido, receita, custo estimado (custo médio), lucro bruto e margem (IF-24). */
  app.get('/api/relatorios/margem', async (req) => {
    exigir(req, 'consulta.relatorios');
    return relatorioMargem(banco, req.query);
  });

  app.get('/api/relatorios/margem.csv', async (req, reply) => {
    exigir(req, 'consulta.relatorios');
    const r = await relatorioMargem(banco, req.query);
    return enviarCsv(reply, `margem-por-produto-${r.periodo.de}-a-${r.periodo.ate}.csv`, csvMargem(r));
  });

  /** Resultado do período (padrão: mês atual): vendas − devoluções − custo − despesas (IF-25). */
  app.get('/api/relatorios/resultado', async (req) => {
    exigir(req, 'consulta.relatorios');
    return relatorioResultado(banco, req.query);
  });

  app.get('/api/relatorios/resultado.csv', async (req, reply) => {
    exigir(req, 'consulta.relatorios');
    const r = await relatorioResultado(banco, req.query);
    const csv = csvResultado(r.resultado, r.periodo, r.detalhes.despesasPorCategoria);
    return enviarCsv(reply, `resultado-${r.periodo.de}-a-${r.periodo.ate}.csv`, csv);
  });

  /** Fiado hoje: total a receber e quem deve mais (mesma conta de /api/fiado/saldos). */
  app.get('/api/relatorios/fiado', async (req) => {
    exigir(req, 'consulta.relatorios');
    const { limite } = validar(z.object({ limite: z.coerce.number().int().min(1).max(50).optional() }), req.query);
    const linhas = await banco.query<{ id: string; nome: string; tipo: string; saldo: unknown; ultimo: unknown }>(
      `SELECT c.id, c.nome, c.tipo, ${SQL_SALDO} AS saldo, max(l.ocorrido_em) AS ultimo
         FROM cliente c JOIN lancamento_fiado l ON l.cliente_id = c.id
        GROUP BY c.id, c.nome, c.tipo
       HAVING ${SQL_SALDO} > 0
        ORDER BY saldo DESC, c.nome`,
    );
    const devedores = linhas.map((l) => ({
      clienteId: l.id,
      nome: l.nome,
      tipo: l.tipo,
      saldoCentavos: num(l.saldo),
      ultimoLancamentoEm: iso(l.ultimo),
    }));
    return {
      totalAReceberCentavos: devedores.reduce((s, d) => s + d.saldoCentavos, 0),
      clientesDevendo: devedores.length,
      maiores: devedores.slice(0, limite ?? 10),
    };
  });
}
