import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  FORMAS_PAGAMENTO,
  MAX_MOTIVO_MOVIMENTO_CAIXA,
  TIPOS_MOVIMENTO_CAIXA,
  calcularGaveta,
  conferirSangria,
  diferencaGaveta,
  validarFundoTroco,
  validarMovimentoCaixa,
  type FormaPagamento,
  type TipoMovimentoCaixa,
} from '@frutas/dominio';
import { ErroHttp, exigir, validar } from '../http.ts';
import { iso, num, type Executor } from '../banco.ts';

/**
 * Movimentos de caixa do PDV (doc 24): abertura com fundo de troco, sangria, suprimento e fechamento.
 * PROVISÓRIO (doc 19 item 4): abrir NÃO é exigido para vender (rotas/vendas.ts não consulta a sessão);
 * a diferença do fechamento só fica registrada, não bloqueia.
 * - Os ids (sessão e movimento) vêm do caixa: reenviar o mesmo pedido devolve o que já foi gravado (200).
 * - Esperado = fundo + dinheiro das vendas CONCLUÍDAS deste caixa desde a abertura (pela hora da venda,
 *   `criada_em`) + suprimentos − sangrias. Recebimentos de fiado em dinheiro ficam de fora: o modelo atual não diz
 *   em qual gaveta o dinheiro entrou (ver dominio/movimentosCaixa.ts).
 * - Venda feita sem internet e enviada depois entra no resumo quando chegar (se a hora dela estiver dentro da sessão);
 *   o esperado gravado no fechamento é o retrato daquele momento.
 */

interface LinhaSessao {
  id: string;
  dispositivo_id: string;
  aberta_em: unknown;
  aberta_por: string;
  aberta_por_nome: string;
  fundo_centavos: unknown;
  fechada_em: unknown;
  fechada_por_nome: string | null;
  contado_centavos: unknown;
  esperado_centavos: unknown;
  observacao: string | null;
}

const SELECT_SESSAO = `
  SELECT s.*, ua.nome AS aberta_por_nome, uf.nome AS fechada_por_nome
    FROM sessao_caixa s
    JOIN usuario ua ON ua.id = s.aberta_por
    LEFT JOIN usuario uf ON uf.id = s.fechada_por`;

/** Monta a sessão com movimentos e o resumo (vendas por forma, gaveta, diferença se fechada). */
async function montarSessao(db: Executor, s: LinhaSessao) {
  const movimentos = await db.query<{
    id: string;
    tipo: TipoMovimentoCaixa;
    valor_centavos: unknown;
    motivo: string | null;
    usuario_nome: string;
    criado_em: unknown;
  }>(
    `SELECT m.id, m.tipo, m.valor_centavos, m.motivo, u.nome AS usuario_nome, m.criado_em
       FROM movimento_caixa m JOIN usuario u ON u.id = m.usuario_id
      WHERE m.sessao_id = $1 ORDER BY m.criado_em, m.id`,
    [s.id],
  );
  // Vendas deste caixa dentro da sessão (até o fechamento, se fechada).
  // Compara com as colunas da própria sessão (precisão total do timestamptz, sem passar por string).
  const janela = `JOIN sessao_caixa s ON s.id = $1
                  WHERE v.dispositivo_id = s.dispositivo_id AND v.status = 'CONCLUIDA' AND v.criada_em >= s.aberta_em
                    AND (s.fechada_em IS NULL OR v.criada_em <= s.fechada_em)`;
  const params = [s.id];
  const [vendas = { qtd: 0, total: 0 }] = await db.query<{ qtd: unknown; total: unknown }>(
    `SELECT count(*) AS qtd, coalesce(sum(v.total_centavos), 0) AS total FROM venda v ${janela}`,
    params,
  );
  const pagamentos = await db.query<{ forma: FormaPagamento; conta: string | null; valor: unknown }>(
    `SELECT p.forma, p.conta_recebimento AS conta, sum(p.valor_centavos) AS valor
       FROM pagamento_venda p JOIN venda v ON v.id = p.venda_id ${janela}
      GROUP BY p.forma, p.conta_recebimento
      ORDER BY p.forma, p.conta_recebimento NULLS FIRST`,
    params,
  );
  const porForma = Object.fromEntries(FORMAS_PAGAMENTO.map((f) => [f, 0])) as Record<FormaPagamento, number>;
  for (const p of pagamentos) porForma[p.forma] += num(p.valor);

  const movs = movimentos.map((m) => ({
    id: m.id,
    tipo: m.tipo,
    valorCentavos: num(m.valor_centavos),
    motivo: m.motivo,
    usuarioNome: m.usuario_nome,
    criadoEm: iso(m.criado_em),
  }));
  // Devoluções parciais (Q-015) pagas em dinheiro por esta gaveta (rotas/vendas.ts grava a sessão aberta na hora).
  const [devolvido = { total: 0 }] = await db.query<{ total: unknown }>(
    `SELECT coalesce(sum(p.valor_centavos), 0) AS total
       FROM pagamento_devolucao p JOIN devolucao_venda d ON d.id = p.devolucao_id
      WHERE d.sessao_caixa_id = $1 AND p.forma = 'DINHEIRO'`,
    params,
  );
  const gaveta = calcularGaveta({
    fundoCentavos: num(s.fundo_centavos),
    vendasDinheiroCentavos: porForma.DINHEIRO,
    devolucoesDinheiroCentavos: num(devolvido.total),
    movimentos: movs,
  });
  const fechada = s.fechada_em !== null && s.fechada_em !== undefined;
  const contado = s.contado_centavos === null ? null : num(s.contado_centavos);
  const esperadoGravado = s.esperado_centavos === null ? null : num(s.esperado_centavos);
  return {
    id: s.id,
    dispositivoId: s.dispositivo_id,
    abertaEm: iso(s.aberta_em),
    abertaPorNome: s.aberta_por_nome,
    fundoCentavos: num(s.fundo_centavos),
    fechadaEm: fechada ? iso(s.fechada_em) : null,
    fechadaPorNome: s.fechada_por_nome,
    contadoCentavos: contado,
    esperadoCentavos: esperadoGravado,
    observacao: s.observacao,
    movimentos: movs,
    resumo: {
      quantidadeVendas: num(vendas.qtd),
      totalVendasCentavos: num(vendas.total),
      porForma,
      porConta: pagamentos.map((p) => ({ forma: p.forma, contaRecebimento: p.conta, valorCentavos: num(p.valor) })),
      gaveta,
      diferenca: fechada && contado !== null && esperadoGravado !== null ? diferencaGaveta(contado, esperadoGravado) : null,
    },
  };
}

export type SessaoCaixaResposta = Awaited<ReturnType<typeof montarSessao>>;

async function buscarSessao(db: Executor, id: string, travar = false): Promise<LinhaSessao | null> {
  if (travar) await db.query('SELECT id FROM sessao_caixa WHERE id = $1 FOR UPDATE', [id]);
  const [s] = await db.query<LinhaSessao>(`${SELECT_SESSAO} WHERE s.id = $1`, [id]);
  return s ?? null;
}

async function exigirSessao(db: Executor, id: string, travar = false): Promise<LinhaSessao> {
  const s = await buscarSessao(db, id, travar);
  if (!s) throw new ErroHttp(404, 'sessão de caixa não encontrada');
  return s;
}

const centavos = z.number().int();

export async function rotasCaixa(app: FastifyInstance): Promise<void> {
  const { banco } = app;

  /** Sessão aberta deste caixa (ou null), com movimentos e resumo até agora. */
  app.get('/api/caixa/sessao', async (req) => {
    exigir(req, 'caixa.movimentar');
    const { dispositivoId } = validar(z.object({ dispositivoId: z.uuid() }), req.query);
    const [s] = await banco.query<LinhaSessao>(`${SELECT_SESSAO} WHERE s.dispositivo_id = $1 AND s.fechada_em IS NULL`, [
      dispositivoId.toLowerCase(),
    ]);
    return { sessao: s ? await montarSessao(banco, s) : null };
  });

  /** Abre o caixa com o fundo de troco (pode ser zero). 400 se este caixa já estiver aberto. */
  app.post('/api/caixa/abrir', async (req, reply) => {
    const usuario = exigir(req, 'caixa.movimentar');
    const d = validar(
      z.object({
        id: z.uuid(),
        dispositivoId: z.uuid(),
        dispositivoNome: z.string().trim().min(1).max(60).optional(),
        fundoCentavos: centavos,
      }),
      req.body,
    );
    const fundo = validarFundoTroco(d.fundoCentavos);
    const id = d.id.toLowerCase();
    const dispositivoId = d.dispositivoId.toLowerCase();
    const { linha, nova } = await banco.transacao(async (tx) => {
      // Garante o caixa cadastrado (pode abrir antes da 1ª venda) e trava a linha: duas aberturas ao mesmo tempo esperam.
      await tx.query(
        `INSERT INTO dispositivo (id, nome, ultimo_contato_em) VALUES ($1, $2, now())
         ON CONFLICT (id) DO UPDATE SET ultimo_contato_em = now()`,
        [dispositivoId, d.dispositivoNome ?? 'Caixa'],
      );
      await tx.query('SELECT id FROM dispositivo WHERE id = $1 FOR UPDATE', [dispositivoId]);
      const existente = await buscarSessao(tx, id);
      if (existente) {
        if (existente.dispositivo_id !== dispositivoId || num(existente.fundo_centavos) !== fundo) {
          throw new ErroHttp(409, 'já existe outra abertura de caixa com este id');
        }
        return { linha: existente, nova: false };
      }
      const [aberta] = await tx.query<{ id: string }>(
        'SELECT id FROM sessao_caixa WHERE dispositivo_id = $1 AND fechada_em IS NULL',
        [dispositivoId],
      );
      if (aberta) throw new ErroHttp(400, 'este caixa já está aberto; feche o caixa antes de abrir de novo');
      await tx.query(
        'INSERT INTO sessao_caixa (id, dispositivo_id, aberta_por, fundo_centavos) VALUES ($1, $2, $3, $4)',
        [id, dispositivoId, usuario.id, fundo],
      );
      return { linha: await exigirSessao(tx, id), nova: true };
    });
    return reply.status(nova ? 201 : 200).send({ sessao: await montarSessao(banco, linha) });
  });

  /** Sangria (retirada) ou suprimento (reforço de troco). Sangria acima do esperado em dinheiro: 400. */
  app.post('/api/caixa/movimentos', async (req, reply) => {
    const usuario = exigir(req, 'caixa.movimentar');
    const d = validar(
      z.object({
        id: z.uuid(),
        sessaoId: z.uuid(),
        tipo: z.enum(TIPOS_MOVIMENTO_CAIXA),
        valorCentavos: centavos,
        motivo: z.string().max(MAX_MOTIVO_MOVIMENTO_CAIXA * 2).nullable().optional(),
      }),
      req.body,
    );
    const mov = validarMovimentoCaixa(d);
    const id = d.id.toLowerCase();
    const sessaoId = d.sessaoId.toLowerCase();
    const { linha, novo } = await banco.transacao(async (tx) => {
      // Trava a sessão: movimentos e fechamento do mesmo caixa acontecem um de cada vez.
      const s = await exigirSessao(tx, sessaoId, true);
      const [existente] = await tx.query<{ sessao_id: string; tipo: string; valor_centavos: unknown; motivo: string | null }>(
        'SELECT sessao_id, tipo, valor_centavos, motivo FROM movimento_caixa WHERE id = $1',
        [id],
      );
      if (existente) {
        const igual =
          existente.sessao_id === sessaoId &&
          existente.tipo === mov.tipo &&
          num(existente.valor_centavos) === mov.valorCentavos &&
          existente.motivo === mov.motivo;
        if (!igual) throw new ErroHttp(409, 'já existe outro movimento de caixa com este id');
        return { linha: s, novo: false };
      }
      if (s.fechada_em) throw new ErroHttp(400, 'este caixa já foi fechado; abra o caixa de novo para lançar');
      if (mov.tipo === 'SANGRIA') {
        const atual = await montarSessao(tx, s);
        conferirSangria(mov.valorCentavos, atual.resumo.gaveta.esperadoCentavos);
      }
      await tx.query(
        `INSERT INTO movimento_caixa (id, sessao_id, tipo, valor_centavos, motivo, usuario_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, sessaoId, mov.tipo, mov.valorCentavos, mov.motivo, usuario.id],
      );
      return { linha: s, novo: true };
    });
    return reply.status(novo ? 201 : 200).send({ sessao: await montarSessao(banco, linha) });
  });

  /** Fecha o caixa: grava o contado e o esperado (retrato do momento) e devolve o resumo. Não apaga nada. */
  app.post('/api/caixa/fechar', async (req) => {
    const usuario = exigir(req, 'caixa.fechar');
    const d = validar(
      z.object({
        sessaoId: z.uuid(),
        contadoCentavos: centavos,
        observacao: z.string().trim().max(500).nullable().optional(),
      }),
      req.body,
    );
    const sessaoId = d.sessaoId.toLowerCase();
    const linha = await banco.transacao(async (tx) => {
      const s = await exigirSessao(tx, sessaoId, true);
      if (s.fechada_em) {
        // Reenvio do mesmo fechamento (ex.: a resposta se perdeu): devolve o que já foi gravado.
        if (num(s.contado_centavos) === d.contadoCentavos) return s;
        throw new ErroHttp(400, 'este caixa já foi fechado com outro valor contado');
      }
      const atual = await montarSessao(tx, s);
      const esperado = atual.resumo.gaveta.esperadoCentavos;
      diferencaGaveta(d.contadoCentavos, esperado); // valida o contado (ErroValorInvalido → 400)
      await tx.query(
        `UPDATE sessao_caixa
            SET fechada_em = now(), fechada_por = $2, contado_centavos = $3, esperado_centavos = $4, observacao = $5
          WHERE id = $1`,
        [sessaoId, usuario.id, d.contadoCentavos, esperado, d.observacao || null],
      );
      return exigirSessao(tx, sessaoId);
    });
    return { sessao: await montarSessao(banco, linha) };
  });
}
