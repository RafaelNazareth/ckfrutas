import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { embrulharFalhaDeConexao, erroNoCommit } from './errosBanco.ts';

/**
 * Acesso ao banco com SQL explícito.
 * - Produção: PostgreSQL via `pg` (DATABASE_URL).
 * - Desenvolvimento e testes: PGlite (Postgres em WASM, sem instalação), em memória ou em pasta.
 */

export type Linha = Record<string, unknown>;

export interface Executor {
  query<T = Linha>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface Banco extends Executor {
  transacao<T>(fn: (tx: Executor) => Promise<T>): Promise<T>;
  fechar(): Promise<void>;
}

export async function abrirPGlite(pasta?: string): Promise<Banco> {
  const db = pasta ? new PGlite(pasta) : new PGlite();
  await db.waitReady;
  return {
    async query<T = Linha>(sql: string, params: unknown[] = []) {
      const r = await db.query<T>(sql, params);
      return r.rows;
    },
    async transacao<T>(fn: (tx: Executor) => Promise<T>) {
      return db.transaction(async (tx) =>
        fn({
          async query<U = Linha>(sql: string, params: unknown[] = []) {
            const r = await tx.query<U>(sql, params);
            return r.rows;
          },
        }),
      );
    },
    async fechar() {
      await db.close();
    },
  };
}

/** O que usamos do `pg.Pool` (permite testar a transação sem um PostgreSQL de verdade). */
export interface ClientePg {
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
  /** `release(erro)` descarta a conexão em vez de devolvê-la ao pool. */
  release(erro?: Error | boolean): void;
}
export interface PoolPg {
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
  connect(): Promise<ClientePg>;
  end(): Promise<void>;
}

export type LogErroBanco = (mensagem: string, erro: unknown) => void;
const logPadrao: LogErroBanco = (mensagem, erro) => console.error(mensagem, erro);

export async function abrirPostgres(url: string, log: LogErroBanco = logPadrao): Promise<Banco> {
  return bancoDePool(new pg.Pool({ connectionString: url, max: 10 }) as unknown as PoolPg, log);
}

export function bancoDePool(pool: PoolPg, log: LogErroBanco = logPadrao): Banco {
  // Falha de conexão do driver sem SQLSTATE ("Connection terminated unexpectedly"…) vira 08006 (transitório).
  const executor = (c: PoolPg | ClientePg): Executor => ({
    async query<T = Linha>(sql: string, params: unknown[] = []) {
      try {
        const r = await c.query(sql, params);
        return r.rows as T[];
      } catch (erro) {
        throw embrulharFalhaDeConexao(erro);
      }
    },
  });
  return {
    ...executor(pool),
    async transacao<T>(fn: (tx: Executor) => Promise<T>) {
      let cliente: ClientePg;
      try {
        cliente = await pool.connect();
      } catch (erro) {
        throw embrulharFalhaDeConexao(erro);
      }
      // Se o ROLLBACK falhar, a conexão está em estado desconhecido: descarta em vez de devolver ao pool.
      let descartar: Error | undefined;
      try {
        await cliente.query('BEGIN');
        const resultado = await fn(executor(cliente));
        try {
          await cliente.query('COMMIT');
        } catch (erroCommit) {
          // Sem resposta do servidor ao COMMIT: não dá para saber se gravou (ErroCommitIncerto).
          throw erroNoCommit(erroCommit);
        }
        return resultado;
      } catch (erro) {
        try {
          await cliente.query('ROLLBACK');
        } catch (erroRollback) {
          descartar = erroRollback instanceof Error ? erroRollback : new Error(String(erroRollback));
          log('falha no ROLLBACK; conexão descartada (erro original repassado)', { erroRollback, erroOriginal: erro });
        }
        throw embrulharFalhaDeConexao(erro); // BEGIN sem conexão também vira 08006
      } finally {
        cliente.release(descartar);
      }
    },
    async fechar() {
      await pool.end();
    },
  };
}

const PASTA_MIGRACOES = fileURLToPath(new URL('../migracoes/', import.meta.url));

/** Aplica, em ordem, os arquivos .sql de `migracoes/` ainda não aplicados. */
export async function migrar(banco: Banco): Promise<string[]> {
  const nomes = (await readdir(PASTA_MIGRACOES)).filter((f) => f.endsWith('.sql')).sort();
  const arquivos = [];
  for (const nome of nomes) arquivos.push({ nome, sql: await readFile(PASTA_MIGRACOES + nome, 'utf8') });
  return aplicarMigracoes(banco, arquivos);
}

/**
 * Aplica as migrações dadas (nome + conteúdo), em ordem de nome, pulando as já aplicadas.
 * Separado de `migrar()` para a demonstração no navegador (packages/api-navegador), que não lê disco.
 */
export async function aplicarMigracoes(banco: Banco, arquivos: { nome: string; sql: string }[]): Promise<string[]> {
  await banco.query(`CREATE TABLE IF NOT EXISTS schema_migracao (
    nome text PRIMARY KEY,
    aplicada_em timestamptz NOT NULL DEFAULT now()
  )`);
  const aplicadas = new Set(
    (await banco.query<{ nome: string }>('SELECT nome FROM schema_migracao')).map((l) => l.nome),
  );
  const novas: string[] = [];
  for (const { nome, sql } of [...arquivos].sort((a, b) => (a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : 0))) {
    if (aplicadas.has(nome)) continue;
    await banco.transacao(async (tx) => {
      for (const comando of dividirComandos(sql)) await tx.query(comando);
      await tx.query('INSERT INTO schema_migracao (nome) VALUES ($1)', [nome]);
    });
    novas.push(nome);
  }
  return novas;
}

/** Divide um script em comandos por ";" no fim de linha (as migrações não usam funções com $$). */
function dividirComandos(sql: string): string[] {
  return sql
    .split(/;\s*(?:\r?\n|$)/)
    .map((c) => c.replace(/^\s*--.*$/gm, '').trim())
    .filter((c) => c.length > 0);
}

/** Converte valores numéricos vindos do banco (int8 pode chegar como string ou bigint). */
export function num(valor: unknown): number {
  if (valor === null || valor === undefined) return 0;
  const n = typeof valor === 'bigint' ? Number(valor) : Number(valor);
  if (!Number.isFinite(n)) throw new Error(`valor numérico inválido vindo do banco: ${String(valor)}`);
  return n;
}

export function iso(valor: unknown): string {
  if (valor instanceof Date) return valor.toISOString();
  return new Date(String(valor)).toISOString();
}
