import { abrirPGlite, abrirPostgres, migrar } from './banco.ts';
import { criarApp } from './app.ts';
import { criarUsuario } from './rotas/usuarios.ts';

/**
 * Inicia a API.
 *   DATABASE_URL  → PostgreSQL (produção)
 *   sem DATABASE_URL → PGlite gravando em ./dados-dev (desenvolvimento)
 *   PORT (padrão 3333)
 *   ADMIN_LOGIN / ADMIN_SENHA / ADMIN_NOME → cria o primeiro admin se ainda não houver usuários
 *   PAGAMENTO_GATEWAY → gateway da loja online (padrão 'simulado'; valor desconhecido impede a subida).
 *     Ver src/pagamento/gateway.ts.
 */
const banco = process.env.DATABASE_URL
  ? await abrirPostgres(process.env.DATABASE_URL)
  : await abrirPGlite(process.env.PGLITE_DIR ?? './dados-dev');

const novas = await migrar(banco);
if (novas.length) console.log(`migrações aplicadas: ${novas.join(', ')}`);

const [{ total } = { total: 0 }] = await banco.query<{ total: number }>('SELECT count(*)::int AS total FROM usuario');
if (total === 0) {
  const { ADMIN_LOGIN, ADMIN_SENHA, ADMIN_NOME } = process.env;
  if (ADMIN_LOGIN && ADMIN_SENHA) {
    await criarUsuario(banco, { nome: ADMIN_NOME ?? ADMIN_LOGIN, login: ADMIN_LOGIN, senha: ADMIN_SENHA, perfil: 'ADMIN' });
    console.log(`administrador inicial criado: ${ADMIN_LOGIN}`);
  } else {
    console.warn('nenhum usuário cadastrado: defina ADMIN_LOGIN e ADMIN_SENHA ou use `npm run criar-usuario`');
  }
}

const app = await criarApp({ banco, logger: true });
if (app.gateway.simulado) {
  // Com o simulado, qualquer pessoa "paga" um pedido por /simular-pagamento: só para demonstração.
  app.log.warn('pagamento da loja online SIMULADO (PAGAMENTO_GATEWAY=simulado): nenhum dinheiro real é cobrado');
}
const porta = Number(process.env.PORT ?? 3333);
await app.listen({ port: porta, host: process.env.HOST ?? '127.0.0.1' });

// Desligamento gracioso (docker stop / systemctl stop mandam SIGTERM): para de aceitar conexões, termina as
// requisições em andamento e fecha o banco. Se travar, sai à força depois de 10 s (o docker mata em 10 s de todo jeito).
let encerrando = false;
for (const sinal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sinal, async () => {
    if (encerrando) return;
    encerrando = true;
    app.log.info(`${sinal} recebido: encerrando`);
    setTimeout(() => process.exit(1), 10_000).unref();
    try {
      await app.close();
      await banco.fechar();
      process.exit(0);
    } catch (erro) {
      app.log.error({ err: erro }, 'falha ao encerrar');
      process.exit(1);
    }
  });
}
