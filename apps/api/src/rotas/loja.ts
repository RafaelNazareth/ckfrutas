import type { FastifyInstance, FastifyReply, RouteShorthandOptions } from 'fastify';
import { PRAZO_RESERVA_MINUTOS, UNIDADES, ehUnidade, situacaoNoSite, type CobrancaPublica, type PedidoPublico, type Unidade } from '@frutas/dominio';
import { num } from '../banco.ts';
import { ErroHttp, ErroIntegridade } from '../http.ts';
import { fotoUrlDaLinha, PREFIXO_URL_FOTO, sqlFotoUrl } from '../fotos.ts';
import { configPublica, lerConfigLoja, type ConfigLojaPublica } from '../configLoja.ts';
import { formasAceitas } from '../pagamento/gateway.ts';
import { LimiteTaxa } from '../limiteTaxa.ts';
import {
  descontoDoCupom,
  cobrancaIdDoPedido,
  criarPedido,
  ehUuid,
  expirarReservasVencidas,
  pedidoPublicoComCobranca,
  processarAvisoGateway,
} from '../pedidosOnline.ts';

/**
 * Rotas PÚBLICAS da loja virtual (doc 20 §3.3). Sem login DE PROPÓSITO: exceção à regra
 * "toda rota interna chama exigir(req, …)" do CLAUDE.md — o site de compras (outro domínio, ex. GitHub Pages)
 * lê o catálogo sem conta. Por isso só leitura e só campos que podem ir para a internet:
 * NUNCA expor saldo, reservado, margem, preço de atacado (Q-037 em aberto), custo, usuário ou cliente.
 * A disponibilidade sai só como DISPONIVEL/ESGOTADO (situacaoNoSite; cliente: "Esgotado no momento").
 *
 * Pedidos do site (doc 20 §3.2; lógica em ../pedidosOnline.ts): POST cria e reserva; GET pelo código secreto
 * (UUID) acompanha — NUNCA há listagem pública; o webhook do gateway é só um aviso (o status é consultado no gateway).
 */

const ROTA_CATALOGO = '/api/loja/catalogo';
const ROTA_PEDIDOS = '/api/loja/pedidos';
const ROTA_PEDIDO = '/api/loja/pedidos/:codigo';
const ROTA_SIMULAR = '/api/loja/pedidos/:codigo/simular-pagamento';
const ROTA_FOTO = `${PREFIXO_URL_FOTO}:fotoId`;
const ROTA_CUPOM = '/api/loja/cupons/validar';

interface LinhaCatalogo {
  id: string;
  codigo_curto: number;
  nome: string;
  categoria: string | null;
  unidade: string;
  preco_centavos: unknown;
  icone: string | null;
  foto_url_tela: string | null;
  descricao_site: string | null;
  esgotado_manual: boolean;
  margem_seguranca_milesimos: unknown;
  saldo: unknown;
  reservado: unknown;
}

export interface ProdutoCatalogo {
  id: string;
  codigoCurto: number;
  nome: string;
  categoria: string | null;
  unidade: Unidade;
  fracionavel: boolean;
  /** Preço de VAREJO. Atacado pelo site está em aberto (Q-037): não expor preco_atacado. */
  precoCentavos: number;
  icone: string | null;
  fotoUrl: string | null;
  descricao: string | null;
  situacao: 'DISPONIVEL' | 'ESGOTADO';
}

export interface CatalogoLoja {
  geradoEm: string;
  /** Dados preenchidos pela loja (doc 32 item A). Nunca a chave Pix. */
  loja: ConfigLojaPublica;
  categorias: string[];
  produtos: ProdutoCatalogo[];
}

const ordemPtBr = new Intl.Collator('pt-BR', { sensitivity: 'base' });

/**
 * CORS liberado (qualquer origem) SÓ nas rotas /api/loja/* que o site chama (o site fica em outro domínio).
 * Sem cookies/credenciais: as rotas da loja não usam login. Os métodos liberados são os da própria rota.
 * O cabeçalho vai também nas respostas de erro (400/409…), senão o navegador esconde o erro do site.
 */
function aplicarCors(reply: FastifyReply, metodos: string): FastifyReply {
  return reply
    .header('access-control-allow-origin', '*')
    .header('access-control-allow-methods', metodos)
    .header('access-control-allow-headers', 'content-type')
    .header('access-control-max-age', '86400');
}

/** Opções de rota pública com CORS (aplicado no onSend deste plugin) + a rota OPTIONS do preflight. */
function rotaPublica(app: FastifyInstance, url: string, metodos: string): RouteShorthandOptions {
  app.options(url, { config: { corsLoja: metodos } }, async (_req, reply) => {
    reply.status(204).send();
  });
  return { config: { corsLoja: metodos } };
}

interface RespostaPedido {
  pedido: PedidoPublico;
  cobranca: CobrancaPublica | null;
}

export async function rotasLoja(app: FastifyInstance): Promise<void> {
  const { banco, gateway } = app;

  // Hook só deste plugin (encapsulado): rotas internas não recebem CORS.
  app.addHook('onSend', async (req, reply) => {
    const metodos = req.routeOptions.config?.corsLoja;
    if (metodos) aplicarCors(reply, metodos);
  });

  // Pública de propósito (ver comentário do arquivo): não chama exigir().
  app.get(ROTA_CATALOGO, rotaPublica(app, ROTA_CATALOGO, 'GET, HEAD, OPTIONS'), async (_req, reply): Promise<CatalogoLoja> => {
    // Reservas vencidas voltam a ficar disponíveis antes de montar o catálogo.
    await expirarReservasVencidas(banco);
    const linhas = await banco.query<LinhaCatalogo>(
      `SELECT p.id, p.codigo_curto, p.nome, c.nome AS categoria, p.unidade, p.preco_centavos, p.icone,
              ${sqlFotoUrl('p')} AS foto_url_tela, p.descricao_site, p.esgotado_manual, p.margem_seguranca_milesimos,
              coalesce(s.quantidade_milesimos, 0) AS saldo, coalesce(s.reservado_milesimos, 0) AS reservado
         FROM produto p
         LEFT JOIN categoria c ON c.id = p.categoria_id
         LEFT JOIN saldo_estoque s ON s.produto_id = p.id
        WHERE p.ativo AND p.vendido_online`,
    );

    const produtos = linhas.map((l): ProdutoCatalogo => {
      if (!ehUnidade(l.unidade)) throw new ErroIntegridade(`produto ${l.id} com unidade desconhecida: ${l.unidade}`);
      const { rotulo } = situacaoNoSite({
        saldo: num(l.saldo),
        reservado: num(l.reservado),
        margemSeguranca: num(l.margem_seguranca_milesimos),
        esgotadoManual: l.esgotado_manual,
        vendidoOnline: true, // já filtrado no WHERE (ativo e vendido_online)
      });
      // Montado campo a campo (lista branca): nada da linha do banco vaza por acidente.
      return {
        id: l.id,
        codigoCurto: l.codigo_curto,
        nome: l.nome,
        categoria: l.categoria,
        unidade: l.unidade,
        fracionavel: UNIDADES[l.unidade].fracionavel,
        precoCentavos: num(l.preco_centavos),
        icone: l.icone,
        fotoUrl: fotoUrlDaLinha(l.foto_url_tela),
        descricao: l.descricao_site,
        situacao: rotulo,
      };
    });

    // Por categoria (sem categoria por último) e nome, na ordem do português.
    produtos.sort((a, b) => {
      if (a.categoria !== b.categoria) {
        if (a.categoria === null) return 1;
        if (b.categoria === null) return -1;
        const c = ordemPtBr.compare(a.categoria, b.categoria);
        if (c !== 0) return c;
      }
      return ordemPtBr.compare(a.nome, b.nome);
    });
    const categorias = [...new Set(produtos.flatMap((p) => (p.categoria === null ? [] : [p.categoria])))].sort(
      ordemPtBr.compare,
    );

    reply.header('cache-control', 'public, max-age=60');
    const loja = configPublica(await lerConfigLoja(banco), formasAceitas(gateway), gateway.prazoReservaMinutos ?? PRAZO_RESERVA_MINUTOS);
    return { geradoEm: new Date().toISOString(), loja, categorias, produtos };
  });

  /**
   * Foto do produto (migração 006): bytes como foram enviados. O id muda a cada troca de foto, então o cache é
   * "para sempre" (immutable) e o ETag é o próprio id. Fotos antigas continuam servindo (links em cache do site).
   */
  app.get<{ Params: { fotoId: string } }>(ROTA_FOTO, rotaPublica(app, ROTA_FOTO, 'GET, HEAD, OPTIONS'), async (req, reply) => {
    const { fotoId } = req.params;
    if (!ehUuid(fotoId)) throw new ErroHttp(404, 'foto não encontrada');
    const etag = `"${fotoId.toLowerCase()}"`;
    const cache = 'public, max-age=31536000, immutable';
    if (req.headers['if-none-match'] === etag) {
      return reply.status(304).header('etag', etag).header('cache-control', cache).send();
    }
    const [l] = await banco.query<{ tipo: string; dados: Uint8Array }>('SELECT tipo, dados FROM foto_produto WHERE id = $1', [fotoId]);
    if (!l) throw new ErroHttp(404, 'foto não encontrada');
    const dados = Buffer.isBuffer(l.dados) ? l.dados : Buffer.from(l.dados.buffer, l.dados.byteOffset, l.dados.byteLength);
    return reply
      .header('content-type', l.tipo)
      .header('cache-control', cache)
      .header('etag', etag)
      .header('x-content-type-options', 'nosniff')
      .send(dados);
  });

  /**
   * Novo pedido do site (corpo NovoPedidoOnline). 201 criado; 200 se a mesma `idempotencia` já existia;
   * 409 { erro, indisponiveis: [{ produtoId, nome }] } sem revelar saldo.
   */
  /**
   * Freio de cupom por IP (doc 32 item K), dividido entre a conferência e o pedido que traz cupom: senão daria para
   * chutar códigos pelo pedido, e um mesmo IP não segura muitos usos de um cupom limitado com pedidos sem pagar.
   */
  const freioCupom = new LimiteTaxa(20, 10 * 60_000);
  const frearCupom = (req: { ip: string }, reply: { header: (k: string, v: string) => unknown }) => {
    const freio = freioCupom.registrar(req.ip);
    if (!freio.permitido) {
      reply.header('retry-after', String(freio.esperarSegundos));
      throw new ErroHttp(429, 'muitas tentativas de cupom; tente de novo em alguns minutos');
    }
  };

  app.post(ROTA_PEDIDOS, rotaPublica(app, ROTA_PEDIDOS, 'POST, OPTIONS'), async (req, reply) => {
    const cupomNoPedido = (req.body as { cupom?: unknown } | null)?.cupom;
    if (typeof cupomNoPedido === 'string' && cupomNoPedido.trim()) frearCupom(req, reply);
    const r = await criarPedido(banco, gateway, req.body, req.log);
    reply.header('cache-control', 'no-store');
    if (r.tipo === 'INDISPONIVEL') {
      return reply
        .status(409)
        .send({ erro: 'alguns produtos acabaram ou não têm a quantidade pedida', indisponiveis: r.indisponiveis });
    }
    const corpo: RespostaPedido = { pedido: r.pedido, cobranca: r.cobranca };
    return reply.status(r.tipo === 'CRIADO' ? 201 : 200).send(corpo);
  });

  /** Acompanhar o pedido pelo código secreto. Pode mostrar nome e endereço do próprio pedido; telefone não. */
  app.get<{ Params: { codigo: string } }>(
    ROTA_PEDIDO,
    rotaPublica(app, ROTA_PEDIDO, 'GET, HEAD, OPTIONS'),
    async (req, reply): Promise<RespostaPedido> => {
      const { codigo } = req.params;
      if (!ehUuid(codigo)) throw new ErroHttp(404, 'pedido não encontrado');
      await expirarReservasVencidas(banco);
      const r = await pedidoPublicoComCobranca(banco, gateway, codigo, req.log);
      if (!r) throw new ErroHttp(404, 'pedido não encontrado');
      reply.header('cache-control', 'no-store');
      return r;
    },
  );

  /**
   * Só com o gateway SIMULADO (senão 404): "paga" a cobrança no simulador e segue o MESMO fluxo do webhook
   * (registra o aviso, consulta o gateway → confirmarPagamento).
   */
  app.post<{ Params: { codigo: string } }>(
    ROTA_SIMULAR,
    rotaPublica(app, ROTA_SIMULAR, 'POST, OPTIONS'),
    async (req, reply): Promise<RespostaPedido> => {
      if (!gateway.simulado || !gateway.marcarPago) throw new ErroHttp(404, 'rota disponível só com o pagamento simulado');
      const { codigo } = req.params;
      if (!ehUuid(codigo)) throw new ErroHttp(404, 'pedido não encontrado');
      await expirarReservasVencidas(banco);
      const cobrancaId = await cobrancaIdDoPedido(banco, codigo);
      if (cobrancaId === undefined) throw new ErroHttp(404, 'pedido não encontrado');
      if (cobrancaId === null) throw new ErroHttp(409, 'o pedido ainda não tem cobrança');
      gateway.marcarPago(cobrancaId);
      await processarAvisoGateway(banco, gateway, cobrancaId, { simulacao: true, cobrancaId }, req.log);
      reply.header('cache-control', 'no-store');
      const r = await pedidoPublicoComCobranca(banco, gateway, codigo, req.log);
      if (!r) throw new ErroHttp(404, 'pedido não encontrado');
      return r;
    },
  );

  /**
   * Conferir um cupom antes de fechar o pedido (doc 32 item K). Só diz se vale e quanto desconta; o pedido confere de
   * novo (com trava) ao ser criado. Freio por IP para ninguém ficar chutando códigos.
   */
  app.post(ROTA_CUPOM, rotaPublica(app, ROTA_CUPOM, 'POST, OPTIONS'), async (req, reply) => {
    frearCupom(req, reply);
    const corpo = (req.body ?? {}) as { codigo?: unknown; subtotalCentavos?: unknown };
    if (typeof corpo.codigo !== 'string' || corpo.codigo.length > 30) throw new ErroHttp(400, 'informe o cupom');
    const subtotal = Number(corpo.subtotalCentavos);
    if (!Number.isInteger(subtotal) || subtotal < 0 || subtotal > 100_000_000) throw new ErroHttp(400, 'subtotal inválido');
    const c = await descontoDoCupom(banco, corpo.codigo, subtotal, false);
    reply.header('cache-control', 'no-store');
    return { codigo: c.codigo, descricao: c.descricao, descontoCentavos: c.descontoCentavos };
  });

  /**
   * Aviso (webhook) do gateway: servidor→servidor, sem CORS. O corpo NÃO é confiável: dele só sai o id da cobrança,
   * e o status vem de gateway.consultarCobranca. Responde 200 mesmo para cobrança desconhecida (nada a fazer).
   */
  app.post<{ Params: { gateway: string } }>('/api/loja/webhook/:gateway', async (req) => {
    if (req.params.gateway !== gateway.nome) throw new ErroHttp(404, 'gateway desconhecido');
    const resultado = await processarAvisoGateway(banco, gateway, gateway.idDaCobrancaNoAviso(req.body), req.body, req.log);
    return { recebido: true, resultado };
  });
}
