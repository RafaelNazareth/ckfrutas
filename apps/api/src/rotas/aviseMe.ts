import type { FastifyInstance } from 'fastify';
import { situacaoNoSite, validarPedidoAviso } from '@frutas/dominio';
import { num } from '../banco.ts';
import { ErroHttp, exigir, parametroId, validar } from '../http.ts';
import { fotoUrlDaLinha, sqlFotoUrl } from '../fotos.ts';
import { LimiteTaxa } from '../limiteTaxa.ts';
import { ehUuid } from '../pedidosOnline.ts';
import { uuidv7 } from '../util.ts';

/**
 * "Avise-me quando chegar" (IF-02, Fase 3; regras em @frutas/dominio/aviseMe.ts, tabela na migração 013).
 *
 * PÚBLICA (sem login, como as outras /api/loja/*): POST /api/loja/avise-me { produtoId, nome, whatsapp, aceite }.
 * Proteções: corpo até 2 KB; telefone BR validado; um pedido EM ABERTO por produto + telefone (repetir não duplica);
 * até 10 pedidos por endereço IP por hora e até 20 avisos em aberto por telefone; só aceita produto do site que
 * está ESGOTADO. A resposta é a mesma para "novo" e "já estava" (não revela quem já pediu).
 *
 * RETAGUARDA (pedido.gerenciar, a mesma ação dos pedidos do site): lista por produto, com os que VOLTARAM ao estoque
 * primeiro; marcar avisado / descartar. Nada é enviado automaticamente: a tela abre o WhatsApp (wa.me).
 */

const ROTA_PUBLICA = '/api/loja/avise-me';
const LIMITE_CORPO = 2048;
const MAXIMO_POR_IP_HORA = 10;
const MAXIMO_ABERTOS_POR_TELEFONE = 20;

interface LinhaAviso {
  id: string;
  produto_id: string;
  nome: string;
  whatsapp: string;
  criado_em: unknown;
  produto_nome: string;
  foto_url: string | null;
  ativo: boolean;
  vendido_online: boolean;
  esgotado_manual: boolean;
  margem_seguranca_milesimos: unknown;
  saldo: unknown;
  reservado: unknown;
}

export interface InteressadoAviso {
  id: string;
  nome: string;
  whatsapp: string;
  criadoEm: string;
}

export interface ProdutoComInteressados {
  produtoId: string;
  nome: string;
  fotoUrl: string | null;
  /** O produto está DISPONIVEL no site agora: hora de avisar. */
  voltou: boolean;
  interessados: InteressadoAviso[];
}

const iso = (v: unknown) => (v instanceof Date ? v : new Date(String(v))).toISOString();

function situacaoDaLinha(l: { ativo: boolean; vendido_online: boolean; esgotado_manual: boolean; margem_seguranca_milesimos: unknown; saldo: unknown; reservado: unknown }) {
  return situacaoNoSite({
    saldo: num(l.saldo),
    reservado: num(l.reservado),
    margemSeguranca: num(l.margem_seguranca_milesimos),
    esgotadoManual: l.esgotado_manual,
    vendidoOnline: l.ativo && l.vendido_online,
  }).rotulo;
}

const SQL_PRODUTO = `
  SELECT p.id, p.ativo, p.vendido_online, p.esgotado_manual, p.margem_seguranca_milesimos,
         coalesce(s.quantidade_milesimos, 0) AS saldo, coalesce(s.reservado_milesimos, 0) AS reservado
    FROM produto p LEFT JOIN saldo_estoque s ON s.produto_id = p.id`;

export async function rotasAviseMe(app: FastifyInstance): Promise<void> {
  const { banco } = app;
  const porIp = new LimiteTaxa(MAXIMO_POR_IP_HORA, 60 * 60_000);

  // CORS só na rota pública (mesmo critério de rotas/loja.ts; hook encapsulado neste plugin).
  app.addHook('onSend', async (req, reply) => {
    if (req.routeOptions.url !== ROTA_PUBLICA) return;
    reply
      .header('access-control-allow-origin', '*')
      .header('access-control-allow-methods', 'POST, OPTIONS')
      .header('access-control-allow-headers', 'content-type')
      .header('access-control-max-age', '86400');
  });
  app.options(ROTA_PUBLICA, async (_req, reply) => {
    reply.status(204).send();
  });

  // Pública de propósito (ver comentário do arquivo): não chama exigir().
  app.post(ROTA_PUBLICA, { bodyLimit: LIMITE_CORPO }, async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const freio = porIp.registrar(req.ip);
    if (!freio.permitido) {
      reply.header('retry-after', String(freio.esperarSegundos));
      throw new ErroHttp(429, 'Muitos pedidos de aviso deste aparelho. Tente de novo mais tarde.');
    }
    const d = validarPedidoAviso(req.body);
    if (!ehUuid(d.produtoId)) throw new ErroHttp(404, 'produto não encontrado');
    const [p] = await banco.query<Parameters<typeof situacaoDaLinha>[0]>(`${SQL_PRODUTO} WHERE p.id = $1`, [d.produtoId]);
    if (!p || !p.ativo || !p.vendido_online) throw new ErroHttp(404, 'produto não encontrado');
    if (situacaoDaLinha(p) === 'DISPONIVEL') throw new ErroHttp(409, 'este produto está disponível agora: pode comprar');

    const [abertos] = await banco.query<{ n: unknown }>(
      'SELECT count(*) AS n FROM aviso_chegada WHERE whatsapp = $1 AND avisado_em IS NULL AND descartado_em IS NULL',
      [d.whatsapp],
    );
    if (num(abertos?.n ?? 0) >= MAXIMO_ABERTOS_POR_TELEFONE) {
      throw new ErroHttp(429, 'Este WhatsApp já tem muitos avisos pendentes.');
    }
    await banco.query(
      `INSERT INTO aviso_chegada (id, produto_id, nome, whatsapp, aceite_em) VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (produto_id, whatsapp) WHERE avisado_em IS NULL AND descartado_em IS NULL DO NOTHING`,
      [uuidv7(), d.produtoId, d.nome, d.whatsapp],
    );
    // Mesmo status para novo e já existente: o código HTTP não revela se o telefone já pediu aviso (loja-03).
    return reply.status(201).send({ registrado: true });
  });

  /** Interessados em aberto, agrupados por produto: os que voltaram ao estoque primeiro, depois os mais pedidos. */
  app.get('/api/avise-me', async (req) => {
    exigir(req, 'pedido.gerenciar');
    const linhas = await banco.query<LinhaAviso>(
      `SELECT a.id, a.produto_id, a.nome, a.whatsapp, a.criado_em, p.nome AS produto_nome, ${sqlFotoUrl('p')} AS foto_url,
              p.ativo, p.vendido_online, p.esgotado_manual, p.margem_seguranca_milesimos,
              coalesce(s.quantidade_milesimos, 0) AS saldo, coalesce(s.reservado_milesimos, 0) AS reservado
         FROM aviso_chegada a
         JOIN produto p ON p.id = a.produto_id
         LEFT JOIN saldo_estoque s ON s.produto_id = p.id
        WHERE a.avisado_em IS NULL AND a.descartado_em IS NULL
        ORDER BY a.criado_em, a.id
        LIMIT 2000`,
    );
    const porProduto = new Map<string, ProdutoComInteressados>();
    for (const l of linhas) {
      let g = porProduto.get(l.produto_id);
      if (!g) {
        g = { produtoId: l.produto_id, nome: l.produto_nome, fotoUrl: fotoUrlDaLinha(l.foto_url), voltou: situacaoDaLinha(l) === 'DISPONIVEL', interessados: [] };
        porProduto.set(l.produto_id, g);
      }
      g.interessados.push({ id: l.id, nome: l.nome, whatsapp: l.whatsapp, criadoEm: iso(l.criado_em) });
    }
    const produtos = [...porProduto.values()].sort(
      (a, b) => Number(b.voltou) - Number(a.voltou) || b.interessados.length - a.interessados.length || a.nome.localeCompare(b.nome, 'pt-BR'),
    );
    return { produtos, voltaram: produtos.filter((p) => p.voltou).length };
  });

  /** A pessoa da loja mandou a mensagem pelo WhatsApp: marca como avisado (repetir devolve o mesmo horário). */
  app.post('/api/avise-me/:id/avisado', async (req) => {
    const usuario = exigir(req, 'pedido.gerenciar');
    const { id } = validar(parametroId, req.params);
    const [l] = await banco.query<{ avisado_em: unknown; descartado_em: unknown }>(
      `UPDATE aviso_chegada SET avisado_em = coalesce(avisado_em, now()), avisado_por = coalesce(avisado_por, $2)
        WHERE id = $1 AND descartado_em IS NULL
        RETURNING avisado_em, descartado_em`,
      [id, usuario.id],
    );
    if (!l) await naoEncontradoOuConflito(id, 'este pedido de aviso foi descartado');
    return { id, avisadoEm: iso(l!.avisado_em) };
  });

  /** Pedido falso, repetido ou que a loja não vai atender: sai da lista (o registro fica). */
  app.post('/api/avise-me/:id/descartar', async (req) => {
    const usuario = exigir(req, 'pedido.gerenciar');
    const { id } = validar(parametroId, req.params);
    const [l] = await banco.query<{ descartado_em: unknown }>(
      `UPDATE aviso_chegada SET descartado_em = coalesce(descartado_em, now()), descartado_por = coalesce(descartado_por, $2)
        WHERE id = $1 AND avisado_em IS NULL
        RETURNING descartado_em`,
      [id, usuario.id],
    );
    if (!l) await naoEncontradoOuConflito(id, 'este cliente já foi avisado');
    return { id, descartadoEm: iso(l!.descartado_em) };
  });

  async function naoEncontradoOuConflito(id: string, mensagemConflito: string): Promise<never> {
    const [existe] = await banco.query('SELECT 1 FROM aviso_chegada WHERE id = $1', [id]);
    if (!existe) throw new ErroHttp(404, 'pedido de aviso não encontrado');
    throw new ErroHttp(409, mensagemConflito);
  }
}
