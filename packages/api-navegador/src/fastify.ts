/**
 * Fastify "de bolso" para a demonstração no navegador (vite.ts põe um alias de 'fastify' para cá).
 *
 * Implementa SÓ o que apps/api usa, com o mesmo comportamento observável:
 * - rotas get/post/put/patch/delete/options com `:parametros` (HEAD responde como GET);
 * - register (plugin encapsulado: hooks e parsers do filho não vazam para o pai), decorate, decorateRequest;
 * - hooks onRequest e onSend; setErrorHandler;
 * - corpo JSON (vazio com content-type JSON = 400, como o Fastify), limite de tamanho (FST_ERR_CTP_BODY_TOO_LARGE),
 *   addContentTypeParser('*', { parseAs: 'buffer' }) para a foto do produto;
 * - reply.status/code/header/headers/type/send/getHeader; retorno do handler vira JSON.
 *
 * Não é servidor de rede: `processar()` recebe a requisição e devolve status, cabeçalhos e corpo (usado por
 * interceptar.ts no lugar do fetch). Se a API passar a usar outro recurso do Fastify, o erro aparece na hora
 * ("não implementado") — e os testes desta pasta rodam as rotas reais por aqui.
 */
import { Buffer } from 'buffer';

type Hook = (req: Requisicao, reply: Resposta, payload?: unknown) => Promise<unknown> | unknown;
type Handler = (req: Requisicao, reply: Resposta) => Promise<unknown> | unknown;
type ErrorHandler = (erro: unknown, req: Requisicao, reply: Resposta) => Promise<unknown> | unknown;
type Parser = { parseAs: 'buffer'; bodyLimit?: number };

interface OpcoesRota {
  config?: Record<string, unknown>;
  bodyLimit?: number;
}

interface Rota {
  metodo: string;
  partes: string[];
  url: string;
  opcoes: OpcoesRota;
  handler: Handler;
  contexto: Instancia;
}

export interface Logger {
  trace(...a: unknown[]): void;
  debug(...a: unknown[]): void;
  info(...a: unknown[]): void;
  warn(...a: unknown[]): void;
  error(...a: unknown[]): void;
  fatal(...a: unknown[]): void;
  child(): Logger;
}

const logger: Logger = {
  trace() {},
  debug() {},
  info() {},
  warn: (...a) => console.warn('[api demo]', ...a),
  error: (...a) => console.error('[api demo]', ...a),
  fatal: (...a) => console.error('[api demo]', ...a),
  child: () => logger,
};

class ErroFastify extends Error {
  constructor(
    readonly code: string,
    readonly statusCode: number,
    mensagem: string,
  ) {
    super(mensagem);
  }
}

export interface Requisicao {
  method: string;
  url: string;
  headers: Record<string, string>;
  params: Record<string, string>;
  query: Record<string, string | string[]>;
  body: unknown;
  ip: string;
  log: Logger;
  routeOptions: { url: string; method: string; config: Record<string, unknown>; bodyLimit: number };
  [decoracao: string]: unknown;
}

export class Resposta {
  statusCode = 200;
  enviado = false;
  payload: unknown = undefined;
  readonly cabecalhos: Record<string, string> = {};

  get sent() {
    return this.enviado;
  }
  status(n: number) {
    this.statusCode = n;
    return this;
  }
  code(n: number) {
    return this.status(n);
  }
  header(k: string, v: unknown) {
    this.cabecalhos[k.toLowerCase()] = String(v);
    return this;
  }
  headers(obj: Record<string, unknown>) {
    for (const [k, v] of Object.entries(obj)) this.header(k, v);
    return this;
  }
  getHeader(k: string) {
    return this.cabecalhos[k.toLowerCase()];
  }
  type(t: string) {
    return this.header('content-type', t);
  }
  send(payload?: unknown) {
    this.payload = payload;
    this.enviado = true;
    return this;
  }
}

export interface RequisicaoBruta {
  metodo: string;
  /** Caminho com query string, ex.: /api/clientes?busca=ze */
  url: string;
  cabecalhos: Record<string, string>;
  corpo?: Uint8Array;
}

export interface RespostaBruta {
  status: number;
  cabecalhos: Record<string, string>;
  corpo: Uint8Array | string | null;
}

function lerQuery(qs: string): Record<string, string | string[]> {
  const r: Record<string, string | string[]> = {};
  for (const [k, v] of new URLSearchParams(qs)) {
    const atual = r[k];
    if (atual === undefined) r[k] = v;
    else r[k] = Array.isArray(atual) ? [...atual, v] : [atual, v];
  }
  return r;
}

function casar(partes: string[], caminho: string[]): Record<string, string> | null {
  if (partes.length !== caminho.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < partes.length; i++) {
    const p = partes[i]!;
    const c = caminho[i]!;
    if (p.startsWith(':')) {
      if (!c) return null;
      params[p.slice(1)] = decodeURIComponent(c);
    } else if (p !== c) return null;
  }
  return params;
}

class Instancia {
  log: Logger = logger;
  /** Compartilhados por toda a árvore de plugins. */
  protected rotas: Rota[];
  protected decoracoesReq: Record<string, unknown>;
  /** Do contexto (plugin): copiados para o filho ao registrar. */
  protected hooks: { onRequest: Hook[]; onSend: Hook[] };
  protected parsers: Map<string, Parser>;
  protected tratadorErro: ErrorHandler | null;
  readonly bodyLimit: number;

  constructor(opcoes: { bodyLimit?: number } = {}) {
    this.rotas = [];
    this.decoracoesReq = {};
    this.hooks = { onRequest: [], onSend: [] };
    this.parsers = new Map();
    this.tratadorErro = null;
    this.bodyLimit = opcoes.bodyLimit ?? 1_048_576;
  }

  decorate(nome: string, valor: unknown) {
    (this as Record<string, unknown>)[nome] = valor;
    return this;
  }
  decorateRequest(nome: string, valor: unknown) {
    this.decoracoesReq[nome] = valor;
    return this;
  }
  addHook(nome: string, fn: Hook) {
    if (nome !== 'onRequest' && nome !== 'onSend') throw new Error(`hook não implementado na demonstração: ${nome}`);
    this.hooks[nome].push(fn);
    return this;
  }
  setErrorHandler(fn: ErrorHandler) {
    this.tratadorErro = fn;
    return this;
  }
  addContentTypeParser(tipo: string, opcoes: Parser) {
    if (opcoes.parseAs !== 'buffer') throw new Error('parser não implementado na demonstração');
    this.parsers.set(tipo, opcoes);
    return this;
  }

  async register(plugin: (app: Instancia, opts: unknown) => Promise<void> | void, opts: unknown = {}) {
    const filho = Object.create(this) as Instancia;
    filho.hooks = { onRequest: [...this.hooks.onRequest], onSend: [...this.hooks.onSend] };
    filho.parsers = new Map(this.parsers);
    await plugin(filho, opts);
  }

  private rota(metodo: string, url: string, a: OpcoesRota | Handler, b?: Handler) {
    const handler = (typeof a === 'function' ? a : b) as Handler;
    const opcoes = typeof a === 'function' ? {} : a;
    this.rotas.push({ metodo, url, partes: url.split('/'), opcoes, handler, contexto: this });
    return this;
  }
  get(url: string, a: OpcoesRota | Handler, b?: Handler) {
    return this.rota('GET', url, a, b);
  }
  post(url: string, a: OpcoesRota | Handler, b?: Handler) {
    return this.rota('POST', url, a, b);
  }
  put(url: string, a: OpcoesRota | Handler, b?: Handler) {
    return this.rota('PUT', url, a, b);
  }
  patch(url: string, a: OpcoesRota | Handler, b?: Handler) {
    return this.rota('PATCH', url, a, b);
  }
  delete(url: string, a: OpcoesRota | Handler, b?: Handler) {
    return this.rota('DELETE', url, a, b);
  }
  options(url: string, a: OpcoesRota | Handler, b?: Handler) {
    return this.rota('OPTIONS', url, a, b);
  }

  async ready() {
    return this;
  }
  async close() {}
  async listen(): Promise<never> {
    throw new Error('listen não existe na demonstração no navegador');
  }

  /** Atende uma requisição como o Fastify atenderia (sem rede). */
  async processar(r: RequisicaoBruta): Promise<RespostaBruta> {
    const metodo = r.metodo.toUpperCase();
    const [caminho = '', qs = ''] = r.url.split('?', 2) as [string, string?];
    const pedacos = caminho.split('/');
    const buscar = metodo === 'HEAD' ? 'GET' : metodo;
    let rota: Rota | undefined;
    let params: Record<string, string> = {};
    for (const x of this.rotas) {
      if (x.metodo !== buscar) continue;
      const p = casar(x.partes, pedacos);
      if (p) {
        rota = x;
        params = p;
        break;
      }
    }
    const reply = new Resposta();
    if (!rota) {
      reply.status(404).send({ message: `Route ${metodo}:${caminho} not found`, error: 'Not Found', statusCode: 404 });
      return this.serializar(reply, metodo);
    }

    const ctx = rota.contexto;
    const cabecalhos: Record<string, string> = {};
    for (const [k, v] of Object.entries(r.cabecalhos)) cabecalhos[k.toLowerCase()] = v;
    const limite = rota.opcoes.bodyLimit ?? this.bodyLimit;
    const req: Requisicao = {
      ...structuredClone(this.decoracoesReq),
      method: metodo,
      url: r.url,
      headers: cabecalhos,
      params,
      query: lerQuery(qs),
      body: undefined,
      ip: '127.0.0.1',
      log: logger,
      routeOptions: { url: rota.url, method: rota.metodo, config: rota.opcoes.config ?? {}, bodyLimit: limite },
    };

    try {
      for (const h of ctx.hooks.onRequest) await h(req, reply);
      if (!reply.enviado) {
        // Como o Fastify: GET/HEAD nunca leem corpo; DELETE/OPTIONS só se vier corpo; POST/PUT/PATCH sempre.
        const temCorpo = !!r.corpo && r.corpo.length > 0;
        const ler = metodo === 'POST' || metodo === 'PUT' || metodo === 'PATCH' || ((metodo === 'DELETE' || metodo === 'OPTIONS') && temCorpo);
        if (ler) req.body = this.lerCorpo(ctx, cabecalhos['content-type'], r.corpo, limite);
        const resultado = await rota.handler(req, reply);
        if (!reply.enviado && resultado !== reply) reply.send(resultado);
      }
    } catch (erro) {
      const tratador = ctx.tratadorErro ?? (this as Instancia).tratadorErro;
      reply.enviado = false;
      if (!tratador) throw erro;
      const resultado = await tratador(erro, req, reply);
      if (!reply.enviado && resultado !== reply) reply.send(resultado);
    }

    for (const h of ctx.hooks.onSend) await h(req, reply, reply.payload);
    return this.serializar(reply, metodo);
  }

  private lerCorpo(ctx: Instancia, tipo: string | undefined, corpo: Uint8Array | undefined, limite: number): unknown {
    const vazio = !corpo || corpo.length === 0;
    if (!tipo) return vazio ? undefined : Buffer.from(corpo!).toString('utf8');
    const t = tipo.split(';')[0]!.trim().toLowerCase();
    if (t === 'application/json') {
      if (vazio) {
        throw new ErroFastify('FST_ERR_CTP_EMPTY_JSON_BODY', 400, "Body cannot be empty when content-type is set to 'application/json'");
      }
      if (corpo!.length > limite) throw new ErroFastify('FST_ERR_CTP_BODY_TOO_LARGE', 413, 'Request body is too large');
      try {
        return JSON.parse(Buffer.from(corpo!).toString('utf8'));
      } catch {
        throw new ErroFastify('FST_ERR_CTP_INVALID_JSON_BODY', 400, 'Body is not valid JSON');
      }
    }
    const parser = ctx.parsers.get(t) ?? ctx.parsers.get('*');
    if (parser) {
      const limiteParser = parser.bodyLimit ?? limite;
      if (corpo && corpo.length > Math.min(limiteParser, limite)) {
        throw new ErroFastify('FST_ERR_CTP_BODY_TOO_LARGE', 413, 'Request body is too large');
      }
      return Buffer.from(corpo ?? new Uint8Array());
    }
    if (t === 'text/plain') return vazio ? '' : Buffer.from(corpo!).toString('utf8');
    throw new ErroFastify('FST_ERR_CTP_INVALID_MEDIA_TYPE', 415, `Unsupported Media Type: ${t}`);
  }

  private serializar(reply: Resposta, metodo: string): RespostaBruta {
    const cab = { ...reply.cabecalhos };
    const p = reply.payload;
    let corpo: Uint8Array | string | null;
    if (p === undefined || p === null) corpo = p === null ? 'null' : null;
    else if (p instanceof Uint8Array) {
      corpo = p;
      cab['content-type'] ??= 'application/octet-stream';
    } else if (typeof p === 'string') {
      corpo = p;
      cab['content-type'] ??= 'text/plain; charset=utf-8';
    } else {
      corpo = JSON.stringify(p);
      cab['content-type'] ??= 'application/json; charset=utf-8';
    }
    if (p === null) cab['content-type'] ??= 'application/json; charset=utf-8';
    if (metodo === 'HEAD' || reply.statusCode === 204 || reply.statusCode === 304) corpo = null;
    return { status: reply.statusCode, cabecalhos: cab, corpo };
  }
}

export type FastifyNavegador = Instancia;

export default function Fastify(opcoes: { bodyLimit?: number } = {}): Instancia {
  return new Instancia(opcoes);
}
