/**
 * Gera o banco JÁ SEMEADO da demonstração (dist-pages/banco-demo.json), no Node, com a API e o Fastify DE VERDADE.
 *
 * Por quê: semear dentro do navegador leva ~50 s no computador (minutos no celular). Com o arquivo pronto, a primeira
 * visita só baixa e carrega os dados (poucos segundos; o Pages entrega o JSON compactado). As vendas "de hoje" ficam com a data do build: o workflow
 * do GitHub Pages republica todo dia de madrugada (doc 29).
 *
 *   npx tsx packages/api-navegador/scripts/gerar-banco.ts dist-pages/banco-demo.json
 */
import { writeFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { migrar, type Banco } from '../../../apps/api/src/banco.ts';
import { criarApp } from '../../../apps/api/src/app.ts';
import { GatewaySimulado } from '../../../apps/api/src/pagamento/simulado.ts';
import { semearDemo } from '../../../apps/api/src/scripts/semeadorDemo.ts';
import { clienteHttpFotos, semearFotos } from '../../../apps/api/src/scripts/fotosDemo.ts';
import { criarAdminDemo, exportarDados } from '../src/nucleo.ts';

const destino = process.argv[2] ?? 'dist-pages/banco-demo.json';

const db = new PGlite();
await db.waitReady;
const banco: Banco = {
  query: async (sql, params = []) => (await db.query(sql, params)).rows as never,
  transacao: (fn) => db.transaction((tx) => fn({ query: async (sql, params = []) => (await tx.query(sql, params)).rows as never })),
  fechar: () => db.close(),
};

await migrar(banco);
const admin = await criarAdminDemo(banco);
const app = await criarApp({ banco, gateway: new GatewaySimulado() });
await app.listen({ port: 0, host: '127.0.0.1' });
const endereco = app.addresses()[0]!;
const apiUrl = `http://127.0.0.1:${endereco.port}`;

const r = await semearDemo({
  apiUrl,
  adminLogin: admin.login,
  adminSenha: admin.senha,
  demoSenha: admin.senha,
  semearFotos: async (token) => {
    await semearFotos(clienteHttpFotos(apiUrl, token));
  },
});
await app.close();
if (r.houveFalha) {
  console.error('a semeadura teve vendas rejeitadas ou sem resposta: banco NÃO gerado');
  process.exit(1);
}
// A sessão do admin criada pela semeadura não serve a ninguém: o banco publicado começa sem sessões.
await banco.query('DELETE FROM sessao');

const texto = JSON.stringify(await exportarDados(banco));
await writeFile(destino, texto);
console.log(`banco da demonstração: ${destino} (${Math.round(texto.length / 1024)} KB)`);
await db.close();
