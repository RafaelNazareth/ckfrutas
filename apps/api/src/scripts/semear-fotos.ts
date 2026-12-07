import { clienteHttpFotos, PASTA_FOTOS_DEMO, semearFotos } from './fotosDemo.ts';

/**
 * Só as FOTOS de demonstração dos produtos (a mesma etapa que roda no fim do semear-demo), contra a API já rodando.
 * Mesmas variáveis do semear-demo: API_URL (padrão http://127.0.0.1:3333), ADMIN_LOGIN, ADMIN_SENHA.
 *
 *   npm run semear-fotos -w @frutas/api
 *   API_URL=http://127.0.0.1:3400 ADMIN_LOGIN=ketlyn ADMIN_SENHA=... npm run semear-fotos -w @frutas/api
 *
 * Idempotente: produto que já tem foto enviada não é trocado. Sem img/produtos/fotos.json: só avisa.
 */

const API = (process.env.API_URL ?? 'http://127.0.0.1:3333').replace(/\/$/, '');
const ADMIN_LOGIN = process.env.ADMIN_LOGIN ?? 'ketlyn';
const ADMIN_SENHA = process.env.ADMIN_SENHA ?? 'troque-esta-senha';

async function principal(): Promise<void> {
  console.log(`semeando fotos de demonstração (${PASTA_FOTOS_DEMO}) em ${API}`);
  const r = await fetch(`${API}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login: ADMIN_LOGIN, senha: ADMIN_SENHA }),
  });
  if (!r.ok) {
    console.error(`não consegui entrar como "${ADMIN_LOGIN}" (HTTP ${r.status}): defina ADMIN_LOGIN e ADMIN_SENHA de um administrador.`);
    process.exit(1);
  }
  const { token } = (await r.json()) as { token: string };
  await semearFotos(clienteHttpFotos(API, token));
}

principal().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
