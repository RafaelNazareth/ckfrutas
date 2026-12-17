import type { FastifyInstance } from 'fastify';
import type { Banco } from '../src/banco.ts';

/**
 * Roda os MESMOS testes da API contra a versão PHP/MySQL (apps/api-php), por HTTP.
 * Ligado por TESTE_API_PHP=http://127.0.0.1:8090 (servidor `apps/api-php/dev/servidor.sh`, config com teste=true).
 *
 * - Cada contexto ganha um banco MySQL descartável (POST /api/_teste/banco), escolhido pelo cabeçalho x-teste-banco.
 * - `ctx.app.inject(...)` vira um fetch; `remoteAddress` vira o cabeçalho x-teste-ip.
 * - `ctx.banco.query(sql, params)` roda o SQL (escrito para PostgreSQL) com tradução mínima no PHP (/api/_teste/sql).
 * - Não dá para injetar gateway/emissor/falhas de banco em TS: esses testes não se aplicam ao PHP.
 */
export const URL_PHP = process.env.TESTE_API_PHP ?? '';

interface OpcoesInject {
  method?: string;
  url: string;
  payload?: unknown;
  body?: unknown;
  headers?: Record<string, string | undefined>;
  query?: Record<string, string>;
  remoteAddress?: string;
}

export interface RespostaInject {
  statusCode: number;
  body: string;
  rawPayload: Buffer;
  headers: Record<string, string>;
  json(): unknown;
}

async function chamar(nomeBanco: string | null, o: OpcoesInject, gateway: string | null = null): Promise<RespostaInject> {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(o.headers ?? {})) if (v !== undefined) headers[k.toLowerCase()] = String(v);
  if (nomeBanco) headers['x-teste-banco'] = nomeBanco;
  if (gateway) headers['x-teste-gateway'] = gateway;
  if (o.remoteAddress) headers['x-teste-ip'] = o.remoteAddress;
  let corpo: string | Buffer | undefined;
  const p = o.payload ?? o.body;
  if (p !== undefined) {
    if (typeof p === 'string' || Buffer.isBuffer(p)) corpo = p as string | Buffer;
    else {
      corpo = JSON.stringify(p);
      headers['content-type'] ??= 'application/json';
    }
  }
  let url = URL_PHP + o.url;
  if (o.query) url += (url.includes('?') ? '&' : '?') + new URLSearchParams(o.query).toString();
  const r = await fetch(url, { method: o.method ?? 'GET', headers, body: corpo as RequestInit['body'] });
  const buf = Buffer.from(await r.arrayBuffer());
  const hs: Record<string, string> = {};
  r.headers.forEach((v, k) => (hs[k] = v));
  const body = buf.toString('utf8');
  return { statusCode: r.status, body, rawPayload: buf, headers: hs, json: () => JSON.parse(body) };
}

export async function contextoPhp(gateway: string | null = null): Promise<{ app: FastifyInstance; banco: Banco; nome: string }> {
  const criado = await chamar(null, { method: 'POST', url: '/api/_teste/banco' });
  if (criado.statusCode !== 200) throw new Error(`não criou banco de teste no PHP: ${criado.body}`);
  const nome = (criado.json() as { banco: string }).banco;
  const query = async <T>(sql: string, params: unknown[] = []): Promise<T[]> => {
    const r = await chamar(nome, { method: 'POST', url: '/api/_teste/sql', payload: { sql, params } });
    if (r.statusCode !== 200) throw new Error(`SQL de teste falhou no PHP (${r.statusCode}): ${r.body}`);
    return (r.json() as { linhas: T[] }).linhas;
  };
  const banco = {
    query,
    async transacao<T>(fn: (tx: { query: typeof query }) => Promise<T>) {
      return fn({ query });
    },
    async fechar() {
      await chamar(nome, { method: 'DELETE', url: '/api/_teste/banco' });
    },
  } as unknown as Banco;
  const app = {
    inject: (o: OpcoesInject) => chamar(nome, o, gateway),
    close: async () => undefined,
  } as unknown as FastifyInstance;
  return { app, banco, nome };
}
