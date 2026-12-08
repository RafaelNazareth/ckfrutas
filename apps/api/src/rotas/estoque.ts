import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  ehUnidade,
  faltaParaMinimo,
  listaReposicao,
  validarMovimentacao,
  validarQuantidade,
  type TipoMovimentacao,
} from '@frutas/dominio';
import { ErroHttp, ErroIntegridade, exigir, instanteOpcional, validar } from '../http.ts';
import { num, type Executor } from '../banco.ts';
import { uuidv7 } from '../util.ts';

export interface NovaMovimentacao {
  produtoId: string;
  tipo: TipoMovimentacao;
  deltaMilesimos: number;
  custoUnitarioCentavos?: number | null;
  motivo?: string | null;
  origemTipo?: string | null;
  origemId?: string | null;
  /** null = feito pelo sistema (ex.: pedido do site pago pelo gateway). */
  usuarioId: string | null;
  ocorridoEm?: string | null;
  /** Rastreio de operação sincronizada do caixa (doc 10 §10.1 "Origem"). */
  dispositivoId?: string | null;
  operacaoId?: string | null;
}

/** Grava a movimentação (livro imutável) e atualiza o saldo materializado na MESMA transação. */
export async function aplicarMovimentacao(tx: Executor, m: NovaMovimentacao): Promise<number> {
  validarMovimentacao({ produtoId: m.produtoId, tipo: m.tipo, delta: m.deltaMilesimos });
  await tx.query(
    `INSERT INTO movimentacao_estoque (id, produto_id, tipo, delta_milesimos, custo_unitario_centavos, motivo,
                                       origem_tipo, origem_id, usuario_id, ocorrido_em, dispositivo_id, operacao_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, coalesce($10::timestamptz, now()), $11, $12)`,
    [
      uuidv7(),
      m.produtoId,
      m.tipo,
      m.deltaMilesimos,
      m.custoUnitarioCentavos ?? null,
      m.motivo ?? null,
      m.origemTipo ?? null,
      m.origemId ?? null,
      m.usuarioId,
      m.ocorridoEm ?? null,
      m.dispositivoId ?? null,
      m.operacaoId ?? null,
    ],
  );
  const [s] = await tx.query<{ quantidade_milesimos: unknown }>(
    `INSERT INTO saldo_estoque (produto_id, quantidade_milesimos) VALUES ($1, $2)
     ON CONFLICT (produto_id) DO UPDATE
       SET quantidade_milesimos = saldo_estoque.quantidade_milesimos + EXCLUDED.quantidade_milesimos,
           atualizado_em = now()
     RETURNING quantidade_milesimos`,
    [m.produtoId, m.deltaMilesimos],
  );
  return num(s?.quantidade_milesimos);
}

async function unidadeDoProduto(tx: Executor, produtoId: string) {
  const [p] = await tx.query<{ unidade: string; nome: string }>('SELECT unidade, nome FROM produto WHERE id = $1', [
    produtoId,
  ]);
  if (!p) throw new ErroHttp(400, `produto ${produtoId} não existe`);
  // Cadastro corrompido: erro interno (logado), mesma classe usada na sincronização de vendas.
  if (!ehUnidade(p.unidade)) throw new ErroIntegridade(`unidade desconhecida no produto ${p.nome} (${p.unidade})`);
  return p.unidade;
}

export async function rotasEstoque(app: FastifyInstance): Promise<void> {
  const { banco } = app;

  app.get('/api/fornecedores', async (req) => {
    exigir(req, 'estoque.compra');
    return banco.query('SELECT id, nome, telefone, ativo FROM fornecedor ORDER BY nome');
  });

  app.post('/api/fornecedores', async (req, reply) => {
    exigir(req, 'estoque.compra');
    const d = validar(
      z.object({ nome: z.string().trim().min(1).max(120), telefone: z.string().trim().max(30).optional() }),
      req.body,
    );
    const id = uuidv7();
    await banco.query('INSERT INTO fornecedor (id, nome, telefone) VALUES ($1, $2, $3)', [id, d.nome, d.telefone ?? null]);
    return reply.status(201).send({ id });
  });

  /** Compra = entrada de mercadoria (RF-067). Custo e fornecedor opcionais até a cliente confirmar (Q-032). */
  app.post('/api/compras', async (req, reply) => {
    const usuario = exigir(req, 'estoque.compra');
    const d = validar(
      z.object({
        fornecedorId: z.uuid().optional(),
        observacao: z.string().trim().max(500).optional(),
        ocorridoEm: instanteOpcional,
        itens: z
          .array(
            z.object({
              produtoId: z.uuid(),
              quantidadeMilesimos: z.number().int().positive(),
              custoUnitarioCentavos: z.number().int().min(0).optional(),
            }),
          )
          .min(1)
          .max(200),
      }),
      req.body,
    );
    const compraId = uuidv7();
    await banco.transacao(async (tx) => {
      let total: number | null = 0;
      for (const item of d.itens) {
        const unidade = await unidadeDoProduto(tx, item.produtoId);
        validarQuantidade(unidade, item.quantidadeMilesimos);
        if (item.custoUnitarioCentavos === undefined) total = null;
        else if (total !== null) total += Math.round((item.custoUnitarioCentavos * item.quantidadeMilesimos) / 1000);
      }
      await tx.query(
        `INSERT INTO compra (id, fornecedor_id, observacao, total_centavos, usuario_id, ocorrido_em)
         VALUES ($1, $2, $3, $4, $5, coalesce($6::timestamptz, now()))`,
        [compraId, d.fornecedorId ?? null, d.observacao ?? null, total, usuario.id, d.ocorridoEm ?? null],
      );
      for (const item of d.itens) {
        await aplicarMovimentacao(tx, {
          produtoId: item.produtoId,
          tipo: 'ENTRADA',
          deltaMilesimos: item.quantidadeMilesimos,
          custoUnitarioCentavos: item.custoUnitarioCentavos ?? null,
          origemTipo: 'COMPRA',
          origemId: compraId,
          usuarioId: usuario.id,
          ocorridoEm: d.ocorridoEm ?? null,
        });
      }
    });
    return reply.status(201).send({ id: compraId });
  });

  /** Perda (fruta estragada) ou ajuste por contagem. Motivo obrigatório (RF-012). */
  app.post('/api/estoque/ajustes', async (req, reply) => {
    const usuario = exigir(req, 'estoque.perda_ajuste');
    const d = validar(
      z.object({
        produtoId: z.uuid(),
        tipo: z.enum(['PERDA', 'AJUSTE']),
        deltaMilesimos: z.number().int().refine((v) => v !== 0, 'quantidade não pode ser zero'),
        motivo: z.string().trim().min(3).max(300),
      }),
      req.body,
    );
    const saldo = await banco.transacao(async (tx) => {
      const unidade = await unidadeDoProduto(tx, d.produtoId);
      validarQuantidade(unidade, Math.abs(d.deltaMilesimos));
      return aplicarMovimentacao(tx, { ...d, usuarioId: usuario.id, origemTipo: d.tipo });
    });
    return reply.status(201).send({ saldoMilesimos: saldo });
  });

  /** Lista de reposição: produtos ativos com saldo <= estoque mínimo (regra em dominio/estoque.ts). */
  app.get('/api/estoque/reposicao', async (req) => {
    exigir(req, 'consulta.catalogo');
    const linhas = await banco.query<{
      id: string;
      codigo_curto: number;
      nome: string;
      unidade: string;
      ativo: boolean;
      esgotado_manual: boolean;
      estoque_minimo_milesimos: unknown;
      saldo: unknown;
    }>(
      `SELECT p.id, p.codigo_curto, p.nome, p.unidade, p.ativo, p.esgotado_manual, p.estoque_minimo_milesimos,
              coalesce(s.quantidade_milesimos, 0) AS saldo
         FROM produto p LEFT JOIN saldo_estoque s ON s.produto_id = p.id
        WHERE p.ativo AND p.estoque_minimo_milesimos IS NOT NULL`,
    );
    const produtos = listaReposicao(
      linhas.map((l) => ({
        id: l.id,
        codigoCurto: l.codigo_curto,
        nome: l.nome,
        unidade: l.unidade,
        ativo: l.ativo,
        esgotadoManual: l.esgotado_manual,
        saldoMilesimos: num(l.saldo),
        estoqueMinimoMilesimos: num(l.estoque_minimo_milesimos),
      })),
    ).map((p) => ({ ...p, faltaMilesimos: faltaParaMinimo(p.saldoMilesimos, p.estoqueMinimoMilesimos) }));
    return { quantidade: produtos.length, produtos };
  });

  app.get('/api/estoque/:produtoId/movimentacoes', async (req) => {
    exigir(req, 'consulta.catalogo');
    const { produtoId } = validar(z.object({ produtoId: z.uuid() }), req.params);
    const linhas = await banco.query<Record<string, unknown>>(
      `SELECT m.id, m.tipo, m.delta_milesimos, m.custo_unitario_centavos, m.motivo, m.origem_tipo, m.ocorrido_em,
              u.nome AS usuario_nome
         FROM movimentacao_estoque m LEFT JOIN usuario u ON u.id = m.usuario_id
        WHERE m.produto_id = $1 ORDER BY m.ocorrido_em DESC, m.id DESC LIMIT 500`,
      [produtoId],
    );
    return linhas.map((l) => ({
      id: l.id,
      tipo: l.tipo,
      deltaMilesimos: num(l.delta_milesimos),
      custoUnitarioCentavos: l.custo_unitario_centavos === null ? null : num(l.custo_unitario_centavos),
      motivo: l.motivo,
      origemTipo: l.origem_tipo,
      usuarioNome: l.usuario_nome,
      ocorridoEm: l.ocorrido_em instanceof Date ? l.ocorrido_em.toISOString() : String(l.ocorrido_em),
    }));
  });
}
