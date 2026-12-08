import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  dataLocal,
  FORMAS_PAGAMENTO_DESPESA,
  normalizarCategoria,
  periodoPadrao,
  validarDataDespesa,
  validarPeriodo,
  type DespesaPorCategoria,
  type PeriodoRelatorio,
} from '@frutas/dominio';
import { ErroHttp, exigir, parametroId, validar } from '../http.ts';
import { iso, num, type Executor } from '../banco.ts';
import { uuidv7 } from '../util.ts';

/**
 * Despesas simples da loja (IF-25). Lançar/estornar: `despesa.lancar` (ADMIN; PROVISÓRIO). Ver: `consulta.relatorios`.
 * Nunca apaga: o estorno é uma linha ESTORNO com o mesmo valor e a mesma data da despesa (some do total do período
 * da despesa original). Regras em dominio/despesas.ts.
 */

const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
export const esquemaPeriodoDespesas = z.object({ de: data.optional(), ate: data.optional() });

export function lerPeriodoDespesas(query: unknown): PeriodoRelatorio & { dias: number } {
  const q = validar(esquemaPeriodoDespesas, query);
  const ate = q.ate ?? dataLocal(new Date());
  const p = { de: q.de ?? periodoPadrao(ate).de, ate };
  return { ...p, dias: validarPeriodo(p) };
}

/** Despesas vivas (sem estorno) do período, somadas por categoria; maior primeiro. */
export async function despesasPorCategoria(db: Executor, p: PeriodoRelatorio): Promise<DespesaPorCategoria[]> {
  const linhas = await db.query<{ categoria: string; valor: unknown }>(
    `SELECT d.categoria, sum(d.valor_centavos) AS valor
       FROM despesa d
      WHERE d.tipo = 'DESPESA' AND d.data BETWEEN $1::date AND $2::date
        AND NOT EXISTS (SELECT 1 FROM despesa e WHERE e.estorna_id = d.id)
      GROUP BY d.categoria
      ORDER BY sum(d.valor_centavos) DESC, d.categoria`,
    [p.de, p.ate],
  );
  return linhas.map((l) => ({ categoria: l.categoria, valorCentavos: num(l.valor) }));
}

/** As consultas devolvem a data já como texto (to_char), sem passar por fuso. */
const textoData = (v: unknown) => String(v).slice(0, 10);

export async function rotasDespesas(app: FastifyInstance): Promise<void> {
  const { banco } = app;

  app.get('/api/despesas', async (req) => {
    exigir(req, 'consulta.relatorios');
    const periodo = lerPeriodoDespesas(req.query);
    const linhas = await banco.query<Record<string, unknown>>(
      `SELECT d.id, to_char(d.data, 'YYYY-MM-DD') AS data, d.descricao, d.categoria, d.valor_centavos, d.forma_pagamento,
              d.criado_em, u.nome AS usuario_nome,
              e.id AS estorno_id, e.motivo AS motivo_estorno, e.criado_em AS estornada_em, ue.nome AS estornada_por
         FROM despesa d
         JOIN usuario u ON u.id = d.usuario_id
         LEFT JOIN despesa e ON e.estorna_id = d.id
         LEFT JOIN usuario ue ON ue.id = e.usuario_id
        WHERE d.tipo = 'DESPESA' AND d.data BETWEEN $1::date AND $2::date
        ORDER BY d.data DESC, d.criado_em DESC, d.id DESC`,
      [periodo.de, periodo.ate],
    );
    const despesas = linhas.map((l) => ({
      id: l.id as string,
      data: textoData(l.data),
      descricao: l.descricao as string,
      categoria: l.categoria as string,
      valorCentavos: num(l.valor_centavos),
      formaPagamento: (l.forma_pagamento as string | null) ?? null,
      usuarioNome: l.usuario_nome as string,
      criadoEm: iso(l.criado_em),
      estornada: l.estorno_id !== null,
      motivoEstorno: (l.motivo_estorno as string | null) ?? null,
      estornadaEm: l.estornada_em === null ? null : iso(l.estornada_em),
      estornadaPor: (l.estornada_por as string | null) ?? null,
    }));
    return {
      periodo,
      despesas,
      totalCentavos: despesas.filter((d) => !d.estornada).reduce((s, d) => s + d.valorCentavos, 0),
      porCategoria: await despesasPorCategoria(banco, periodo),
    };
  });

  app.post('/api/despesas', async (req, reply) => {
    const usuario = exigir(req, 'despesa.lancar');
    const d = validar(
      z.object({
        data: data.optional(),
        descricao: z.string().trim().min(1, 'informe a descrição').max(200),
        categoria: z.string().max(200),
        valorCentavos: z.number().int().positive('informe o valor').max(1_000_000_000),
        formaPagamento: z.enum(FORMAS_PAGAMENTO_DESPESA),
      }),
      req.body,
    );
    const hoje = dataLocal(new Date());
    const dia = d.data ?? hoje;
    validarDataDespesa(dia, hoje);
    const categoria = normalizarCategoria(d.categoria);
    const id = uuidv7();
    await banco.query(
      `INSERT INTO despesa (id, tipo, data, descricao, categoria, valor_centavos, forma_pagamento, usuario_id)
       VALUES ($1, 'DESPESA', $2::date, $3, $4, $5, $6, $7)`,
      [id, dia, d.descricao, categoria, d.valorCentavos, d.formaPagamento, usuario.id],
    );
    return reply.status(201).send({ id });
  });

  /** Estorno do valor inteiro, na mesma data da despesa (corrige lançamento errado sem apagar). */
  app.post('/api/despesas/:id/estornar', async (req, reply) => {
    const usuario = exigir(req, 'despesa.lancar');
    const { id } = validar(parametroId, req.params);
    const { motivo } = validar(z.object({ motivo: z.string().trim().min(3, 'diga o motivo do estorno').max(300) }), req.body);
    const estornoId = uuidv7();
    await banco.transacao(async (tx) => {
      const [original] = await tx.query<Record<string, unknown>>(
        `SELECT id, tipo, to_char(data, 'YYYY-MM-DD') AS data, descricao, categoria, valor_centavos, forma_pagamento FROM despesa WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (!original) throw new ErroHttp(404, 'despesa não encontrada');
      if (original.tipo !== 'DESPESA') throw new ErroHttp(400, 'um estorno não pode ser estornado');
      const [ja] = await tx.query('SELECT 1 FROM despesa WHERE estorna_id = $1', [id]);
      if (ja) throw new ErroHttp(400, 'esta despesa já foi estornada');
      await tx.query(
        `INSERT INTO despesa (id, tipo, data, descricao, categoria, valor_centavos, forma_pagamento, estorna_id, motivo, usuario_id)
         VALUES ($1, 'ESTORNO', $2::date, $3, $4, $5, $6, $7, $8, $9)`,
        [
          estornoId,
          textoData(original.data),
          original.descricao,
          original.categoria,
          num(original.valor_centavos),
          original.forma_pagamento,
          id,
          motivo,
          usuario.id,
        ],
      );
    });
    return reply.status(201).send({ id: estornoId });
  });
}
