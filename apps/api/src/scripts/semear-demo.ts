import { clienteHttpFotos, semearFotos } from './fotosDemo.ts';
import { semearDemo } from './semeadorDemo.ts';

/**
 * Dados de DEMONSTRAÇÃO para o ambiente de DEV, contra a API já rodando (o que é semeado: ver semeadorDemo.ts).
 *
 *   npm run semear-demo -w @frutas/api
 *   API_URL=http://127.0.0.1:3333 ADMIN_LOGIN=ketlyn ADMIN_SENHA=... npm run semear-demo -w @frutas/api
 *
 * Variáveis: API_URL (padrão http://127.0.0.1:3333), ADMIN_LOGIN, ADMIN_SENHA (admin existente),
 * DEMO_SENHA (senha dos usuários de demonstração criados; padrão "demo-1234").
 */

const API = (process.env.API_URL ?? 'http://127.0.0.1:3333').replace(/\/$/, '');

semearDemo({
  apiUrl: API,
  adminLogin: process.env.ADMIN_LOGIN ?? 'ketlyn',
  adminSenha: process.env.ADMIN_SENHA ?? 'troque-esta-senha',
  demoSenha: process.env.DEMO_SENHA ?? 'demo-1234',
  // Fotos reais dos produtos (img/produtos/fotos.json); sem o arquivo, só avisa. Também: npm run semear-fotos.
  semearFotos: async (admin) => {
    await semearFotos(clienteHttpFotos(API, admin));
  },
})
  .then((r) => {
    if (r.houveFalha) process.exitCode = 1;
  })
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    console.error('defina ADMIN_LOGIN e ADMIN_SENHA de um administrador existente.');
    process.exit(1);
  });
