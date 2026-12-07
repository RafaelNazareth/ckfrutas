import { describe, expect, it, vi } from 'vitest';
import { bancoDePool, type PoolPg } from '../src/banco.ts';
import { classificarErroBanco, ehCommitIncerto } from '../src/errosBanco.ts';

/** Pool falso do `pg`: registra comandos e como a conexão foi devolvida. */
function poolFalso(
  opcoes: {
    falharRollback?: boolean;
    /** Erro lançado por um comando específico (ex.: 'COMMIT', 'SELECT 1'). */
    falhar?: { sql: string; erro: unknown };
    /** Erro lançado por pool.connect(). */
    falharConnect?: unknown;
  } = {},
) {
  const comandos: string[] = [];
  const devolucoes: unknown[] = [];
  const cliente = {
    async query(sql: string) {
      comandos.push(sql);
      if (sql === 'ROLLBACK' && opcoes.falharRollback) throw Object.assign(new Error('conexão caiu'), { code: '08006' });
      if (opcoes.falhar && sql === opcoes.falhar.sql) throw opcoes.falhar.erro;
      return { rows: [] };
    },
    release(erro?: unknown) {
      devolucoes.push(erro);
    },
  };
  const pool: PoolPg = {
    async query(sql: string) {
      if (opcoes.falhar && sql === opcoes.falhar.sql) throw opcoes.falhar.erro;
      return { rows: [] };
    },
    async connect() {
      if (opcoes.falharConnect) throw opcoes.falharConnect;
      return cliente;
    },
    async end() {},
  };
  return { pool, comandos, devolucoes };
}

describe('transação no PostgreSQL (pg)', () => {
  it('sucesso: BEGIN/COMMIT e devolve a conexão ao pool normalmente', async () => {
    const f = poolFalso();
    const banco = bancoDePool(f.pool);
    expect(await banco.transacao(async (tx) => (await tx.query('SELECT 1'), 42))).toBe(42);
    expect(f.comandos).toEqual(['BEGIN', 'SELECT 1', 'COMMIT']);
    expect(f.devolucoes).toEqual([undefined]);
  });

  it('erro com ROLLBACK ok: repassa o erro original e devolve a conexão normalmente', async () => {
    const f = poolFalso();
    const original = new Error('regra');
    await expect(bancoDePool(f.pool).transacao(async () => Promise.reject(original))).rejects.toBe(original);
    expect(f.comandos).toEqual(['BEGIN', 'ROLLBACK']);
    expect(f.devolucoes).toEqual([undefined]);
  });

  it('falha no ROLLBACK: loga, descarta a conexão quebrada (release(erro)) e repassa o erro original', async () => {
    const f = poolFalso({ falharRollback: true });
    const log = vi.fn();
    const original = new Error('regra');
    await expect(bancoDePool(f.pool, log).transacao(async () => Promise.reject(original))).rejects.toBe(original);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]![0])).toMatch(/ROLLBACK/);
    expect(f.devolucoes).toHaveLength(1);
    expect(f.devolucoes[0]).toBeInstanceOf(Error);
  });
});

describe('falhas de conexão do driver (sem SQLSTATE) viram 08006 — transitório', () => {
  const semCodigo = [
    'Connection terminated unexpectedly',
    'Connection terminated due to connection timeout',
    'timeout exceeded when trying to connect',
    'Client has encountered a connection error and is not queryable',
  ];
  for (const mensagem of semCodigo) {
    it(`query fora de transação: "${mensagem}"`, async () => {
      const original = new Error(mensagem);
      const f = poolFalso({ falhar: { sql: 'SELECT 1', erro: original } });
      const erro = await bancoDePool(f.pool).query('SELECT 1').catch((e: unknown) => e);
      expect(classificarErroBanco(erro)).toBe('TRANSITORIO');
      expect((erro as { code: string }).code).toBe('08006');
      expect((erro as Error).message).toContain(mensagem);
      expect((erro as { cause: unknown }).cause).toBe(original);
    });
  }

  it('pool.connect() com timeout: 08006 (transitório)', async () => {
    const f = poolFalso({ falharConnect: new Error('timeout exceeded when trying to connect') });
    const erro = await bancoDePool(f.pool).transacao(async () => 1).catch((e: unknown) => e);
    expect(classificarErroBanco(erro)).toBe('TRANSITORIO');
    expect(ehCommitIncerto(erro)).toBe(false);
  });

  it('dentro da transação, antes do COMMIT: 08006 e NÃO é incerto (nada foi confirmado)', async () => {
    const f = poolFalso({ falhar: { sql: 'SELECT 1', erro: new Error('Connection terminated unexpectedly') } });
    const erro = await bancoDePool(f.pool).transacao(async (tx) => tx.query('SELECT 1')).catch((e: unknown) => e);
    expect(classificarErroBanco(erro)).toBe('TRANSITORIO');
    expect(ehCommitIncerto(erro)).toBe(false);
  });

  it('erro comum sem relação com conexão continua sem código (não vira transitório)', async () => {
    const original = new Error('bug qualquer');
    const f = poolFalso({ falhar: { sql: 'SELECT 1', erro: original } });
    await expect(bancoDePool(f.pool).query('SELECT 1')).rejects.toBe(original);
  });
});

describe('falha no COMMIT: resultado incerto', () => {
  it('conexão caiu durante o COMMIT: erro marcado como incerto (e ainda transitório para quem é idempotente)', async () => {
    const f = poolFalso({ falhar: { sql: 'COMMIT', erro: new Error('Connection terminated unexpectedly') } });
    const erro = await bancoDePool(f.pool).transacao(async () => 1).catch((e: unknown) => e);
    expect(ehCommitIncerto(erro)).toBe(true);
    expect(classificarErroBanco(erro)).toBe('TRANSITORIO');
  });

  it('COMMIT com SQLSTATE de conexão (08006/57P01) também é incerto', async () => {
    for (const code of ['08006', '57P01', 'ECONNRESET']) {
      const f = poolFalso({ falhar: { sql: 'COMMIT', erro: Object.assign(new Error('caiu'), { code }) } });
      const erro = await bancoDePool(f.pool).transacao(async () => 1).catch((e: unknown) => e);
      expect(ehCommitIncerto(erro), code).toBe(true);
    }
  });

  it('COMMIT recusado pelo servidor (40001/23505): a transação foi desfeita com certeza — não é incerto', async () => {
    for (const code of ['40001', '23505']) {
      const original = Object.assign(new Error('recusado'), { code });
      const f = poolFalso({ falhar: { sql: 'COMMIT', erro: original } });
      const erro = await bancoDePool(f.pool).transacao(async () => 1).catch((e: unknown) => e);
      expect(erro, code).toBe(original);
      expect(ehCommitIncerto(erro)).toBe(false);
    }
  });
});
