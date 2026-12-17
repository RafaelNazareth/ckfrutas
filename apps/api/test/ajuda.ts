import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { abrirPGlite, abrirPostgres, migrar, type Banco } from '../src/banco.ts';
import { criarApp, type OpcoesApp } from '../src/app.ts';
import { criarUsuario } from '../src/rotas/usuarios.ts';
import { erroNoCommit } from '../src/errosBanco.ts';
import { URL_PHP, contextoPhp } from './ajudaPhp.ts';

export interface Contexto {
  app: FastifyInstance;
  banco: Banco;
  tokens: { admin: string; operador: string; consulta: string };
  fechar(): Promise<void>;
}

export interface OpcoesContexto {
  /** Envolve o banco usado pela API (ex.: injetar falhas). `ctx.banco` continua sendo o banco real. */
  envolverBanco?: (b: Banco) => Banco;
  /** Logger do Fastify (ex.: `{ level: 'warn', stream }` para conferir o que foi logado). */
  logger?: OpcoesApp['logger'];
  /** Gateway de pagamento da loja online (padrão: o escolhido por PAGAMENTO_GATEWAY, isto é, o simulado). */
  gateway?: OpcoesApp['gateway'];
  /** Emissor de NFC-e (padrão: o escolhido por FISCAL_EMISSOR, isto é, o de teste). */
  emissorFiscal?: OpcoesApp['emissorFiscal'];
}

/**
 * Banco de cada contexto de teste.
 * - Padrão: PGlite em memória.
 * - Com TESTE_POSTGRES_URL (definida por `npm run testar-postgres`): um PostgreSQL DE VERDADE; cada contexto ganha
 *   um banco novo e vazio (CREATE DATABASE), apagado no `fechar()`. Assim os arquivos de teste rodam em paralelo
 *   sem um enxergar os dados do outro, como no PGlite.
 */
async function abrirBancoDeTeste(): Promise<Banco> {
  const url = process.env.TESTE_POSTGRES_URL;
  if (!url) return abrirPGlite();
  const nome = `teste_${process.pid}_${randomBytes(4).toString('hex')}`;
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${nome}`);
  } finally {
    await admin.end();
  }
  const urlDoBanco = new URL(url);
  urlDoBanco.pathname = `/${nome}`;
  const banco = await abrirPostgres(urlDoBanco.toString());
  return {
    ...banco,
    async fechar() {
      await banco.fechar();
      const a = new pg.Client({ connectionString: url });
      await a.connect();
      try {
        await a.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`);
      } finally {
        await a.end();
      }
    },
  };
}

/** Sobe a API com um Postgres (PGlite em memória, ou o real de TESTE_POSTGRES_URL) e três usuários, um por perfil. */
export async function novoContexto(opcoes: OpcoesContexto = {}): Promise<Contexto> {
  if (URL_PHP) return novoContextoPhp(opcoes);
  const banco = await abrirBancoDeTeste();
  await migrar(banco);
  const senha = 'senha-de-teste-123';
  await criarUsuario(banco, { nome: 'Ketlyn', login: 'ketlyn', senha, perfil: 'ADMIN' });
  await criarUsuario(banco, { nome: 'Funcionário', login: 'caixa1', senha, perfil: 'OPERADOR' });
  await criarUsuario(banco, { nome: 'Jurídico', login: 'juridico', senha, perfil: 'CONSULTA' });
  const app = await criarApp({ banco: opcoes.envolverBanco?.(banco) ?? banco, logger: opcoes.logger ?? false, gateway: opcoes.gateway, emissorFiscal: opcoes.emissorFiscal });
  const login = async (l: string) => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { login: l, senha } });
    if (r.statusCode !== 200) throw new Error(`login ${l} falhou: ${r.body}`);
    return (r.json() as { token: string }).token;
  };
  const tokens = { admin: await login('ketlyn'), operador: await login('caixa1'), consulta: await login('juridico') };
  return {
    app,
    banco,
    tokens,
    async fechar() {
      await app.close();
      await banco.fechar();
    },
  };
}

/** Mesmo contexto, mas contra a API em PHP (TESTE_API_PHP; ver ajudaPhp.ts). */
async function novoContextoPhp(opcoes: OpcoesContexto): Promise<Contexto> {
  // Gateways reais do código (simulado, pix-manual) são escolhidos no PHP por cabeçalho; gateway "falso" em TS não.
  const gatewayPhp = opcoes.gateway && ['simulado', 'pix-manual'].includes(opcoes.gateway.nome) ? opcoes.gateway.nome : null;
  // Emissor de teste: o PHP tem o mesmo (config fiscalEmissor='teste'); falhas forçadas em TS não chegam lá.
  const emissorOk = !opcoes.emissorFiscal || opcoes.emissorFiscal.nome === 'teste';
  if ((opcoes.envolverBanco && !process.env.TESTE_PHP_IGNORAR_FALHAS) || (opcoes.gateway && !gatewayPhp) || !emissorOk || (opcoes.logger && !process.env.TESTE_PHP_IGNORAR_FALHAS)) {
    throw new Error('teste não se aplica à API em PHP (injeta banco/gateway/emissor/logger em TypeScript)');
  }
  const { app, banco } = await contextoPhp(gatewayPhp);
  const senha = 'senha-de-teste-123';
  const login = async (l: string) => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { login: l, senha } });
    if (r.statusCode !== 200) throw new Error(`login ${l} falhou: ${r.body}`);
    return (r.json() as { token: string }).token;
  };
  const tokens = { admin: await login('ketlyn'), operador: await login('caixa1'), consulta: await login('juridico') };
  return {
    app,
    banco,
    tokens,
    async fechar() {
      await banco.fechar();
    },
  };
}

export function comToken(token: string) {
  return { authorization: `Bearer ${token}` };
}

type Executor = Parameters<Parameters<Banco['transacao']>[0]>[0];

/** Erro com SQLSTATE, como o `pg`/PGlite lançam. */
export function erroPg(code: string, mensagem = `erro simulado do banco (${code})`): Error & { code: string } {
  return Object.assign(new Error(mensagem), { code });
}

export interface Injetor {
  /** Chamado antes de cada comando (dentro ou fora de transação). Lançar aqui simula erro do banco. */
  antes: ((sql: string, params: unknown[]) => void) | null;
  /** Pode trocar as linhas devolvidas (ex.: simular cadastro corrompido). */
  depois: ((sql: string, params: unknown[], linhas: unknown[]) => unknown[]) | null;
  /** Executado no banco real logo depois que a transação em curso terminar (simula "outra sincronização"). */
  aposTransacao: Array<(b: Banco) => Promise<void>>;
  /**
   * Simula falha no COMMIT (passa pelo mesmo `erroNoCommit` do banco.ts): a transação é desfeita, mas a API recebe
   * o erro como se a conexão tivesse caído durante o COMMIT. Contador: quantas vezes ainda falhar (Infinity = sempre).
   */
  falharCommit: { erro: unknown; vezes: number } | null;
  /** Todos os comandos executados pela API. */
  registro: { sql: string; params: unknown[] }[];
  limpar(): void;
}

/** Banco que repassa tudo ao real, mas deixa o teste injetar erros (com `code` do PG) e observar comandos. */
export function bancoComFalhas(real: Banco): { banco: Banco; injetor: Injetor } {
  const injetor: Injetor = {
    antes: null,
    depois: null,
    aposTransacao: [],
    falharCommit: null,
    registro: [],
    limpar() {
      this.antes = null;
      this.falharCommit = null;
      this.depois = null;
      this.aposTransacao = [];
      this.registro = [];
    },
  };
  const envolver = (e: Executor): Executor => ({
    async query<T>(sql: string, params: unknown[] = []) {
      injetor.registro.push({ sql, params });
      injetor.antes?.(sql, params);
      const linhas = await e.query<T>(sql, params);
      return (injetor.depois ? injetor.depois(sql, params, linhas) : linhas) as T[];
    },
  });
  const banco: Banco = {
    ...envolver(real),
    async transacao(fn) {
      try {
        return await real.transacao(async (tx) => {
          const resultado = await fn(envolver(tx));
          const fc = injetor.falharCommit;
          if (fc && fc.vezes > 0) {
            fc.vezes -= 1;
            throw erroNoCommit(fc.erro);
          }
          return resultado;
        });
      } finally {
        const pendentes = injetor.aposTransacao.splice(0);
        for (const p of pendentes) await p(real);
      }
    },
    fechar: () => real.fechar(),
  };
  return { banco, injetor };
}

/**
 * Cliente "diferente" para cada pedido do site nos testes: os freios por endereço e por telefone (até 2 pedidos
 * aguardando pagamento ao mesmo tempo — loja-01-residual) têm testes próprios; os outros testes não devem esbarrar neles.
 */
let seqClienteDeTeste = 0;
export function clienteDeTeste(): { ip: string; telefone: string } {
  seqClienteDeTeste += 1;
  const n = seqClienteDeTeste;
  return { ip: `198.19.${Math.floor(n / 250)}.${(n % 250) + 1}`, telefone: `119${String(80_000_000 + n)}` };
}
