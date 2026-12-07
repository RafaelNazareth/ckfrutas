import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import { abrirPostgres, migrar } from '../banco.ts';

/**
 * Roda a suíte da API contra um PostgreSQL DE VERDADE (o de produção), sem Docker e sem instalar nada:
 *   npm run testar-postgres -w @frutas/api            (suíte inteira)
 *   npm run testar-postgres -w @frutas/api -- vendas  (só os arquivos que casam com "vendas")
 *
 * 1. baixa (via npm, pacote `embedded-postgres`, versão 17 = a do docker-compose) e sobe um Postgres temporário
 *    numa porta livre, com a pasta de dados no diretório temporário do sistema;
 * 2. aplica todas as migrações num banco vazio e confere que rodar de novo não aplica nada (idempotência);
 * 3. roda o vitest com TESTE_POSTGRES_URL: cada contexto de teste ganha um banco próprio (test/ajuda.ts);
 * 4. derruba o Postgres e apaga a pasta, mesmo se os testes falharem.
 */

const usuario = 'frutas';
const senha = 'senha-so-do-teste-local';

function portaLivre(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const endereco = s.address();
      s.close(() => (typeof endereco === 'object' && endereco ? resolve(endereco.port) : reject(new Error('sem porta'))));
    });
  });
}

const pasta = await mkdtemp(join(tmpdir(), 'frutas-pg-'));
const porta = await portaLivre();
const pgEmbutido = new EmbeddedPostgres({
  databaseDir: join(pasta, 'dados'),
  user: usuario,
  password: senha,
  port: porta,
  persistent: false,
  // Os testes abrem vários bancos ao mesmo tempo (um por arquivo, um pool de até 10 conexões cada).
  postgresFlags: ['-c', 'max_connections=300', '-c', 'fsync=off'],
  // Igual ao container oficial (UTF8). Sem isto, no Windows o initdb usa WIN1252 e emoji/acentos raros quebram.
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  onLog: () => {},
  onError: (e) => console.error('[postgres]', e),
});

let codigo = 1;
try {
  console.log(`subindo PostgreSQL temporário em 127.0.0.1:${porta} (${pasta})…`);
  await pgEmbutido.initialise();
  await pgEmbutido.start();
  const versao = pgEmbutido.getPgClient();
  await versao.connect();
  const { rows } = await versao.query<{ v: string }>("SELECT current_setting('server_version') AS v");
  await versao.end();
  console.log(`PostgreSQL ${rows[0]?.v} no ar`);

  const base = `postgres://${usuario}:${encodeURIComponent(senha)}@127.0.0.1:${porta}`;

  // Migrações num banco limpo (o mesmo caminho que a API faz ao subir em produção).
  await pgEmbutido.createDatabase('migracoes');
  const banco = await abrirPostgres(`${base}/migracoes`);
  const aplicadas = await migrar(banco);
  const deNovo = await migrar(banco);
  await banco.fechar();
  console.log(`migrações aplicadas no Postgres: ${aplicadas.join(', ')}`);
  if (deNovo.length) throw new Error(`migrar() de novo aplicou de novo: ${deNovo.join(', ')}`);

  codigo = await new Promise<number>((resolve) => {
    // O vitest roda pelo próprio Node (sem shell): os argumentos extras passam sem interpretação.
    const binVitest = fileURLToPath(new URL('vitest.mjs', import.meta.resolve('vitest/package.json')));
    const filho = spawn(process.execPath, [binVitest, 'run', ...process.argv.slice(2)], {
      stdio: 'inherit',
      env: { ...process.env, TESTE_POSTGRES_URL: `${base}/postgres` },
    });
    filho.on('exit', (c) => resolve(c ?? 1));
  });
} catch (erro) {
  console.error('falha ao preparar o PostgreSQL de teste:', erro);
  codigo = 1;
} finally {
  await pgEmbutido.stop().catch((e: unknown) => console.error('falha ao parar o Postgres:', e));
  await rm(pasta, { recursive: true, force: true }).catch(() => {});
}
process.exitCode = codigo;
