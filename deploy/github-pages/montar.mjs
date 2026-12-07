/**
 * Monta a DEMONSTRAÇÃO completa para o GitHub Pages em `dist-pages/` (doc 29):
 *
 *   dist-pages/
 *     index.html      página inicial (deploy/github-pages/index.html): links, logins e roteiro
 *     loja/           site de compras  (apps/loja, DEMO_NAVEGADOR=1)
 *     sistema/        caixa + retaguarda (apps/web, DEMO_NAVEGADOR=1, base /<repo>/sistema/)
 *     banco-demo.json dados da demonstração JÁ semeados (API real no Node): a 1ª visita só carrega (poucos segundos)
 *     fotos-demo/     img/produtos (fotos.json + fotos/): reserva, se o banco-demo.json faltar (semeia no navegador)
 *     404.html        = sistema/index.html (recarregar /<repo>/sistema/fiado no Pages abre o sistema)
 *
 * Site e sistema rodam a API REAL dentro do navegador (packages/api-navegador) e dividem o mesmo banco.
 *
 *   node deploy/github-pages/montar.mjs /nome-do-repositorio/
 *   npm run demo:pages -- /nome-do-repositorio/        (padrão: /)
 *
 * Para ver no computador: `npx vite preview --outDir dist-pages --base /nome-do-repositorio/` não serve as subpastas
 * com o 404; use `node deploy/github-pages/servir.mjs` (simula o Pages).
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const SAIDA = join(RAIZ, 'dist-pages');

let base = process.argv[2] ?? process.env.BASE_PAGES ?? '/';
if (!base.startsWith('/')) base = `/${base}`;
if (!base.endsWith('/')) base = `${base}/`;

function rodar(pasta, env) {
  const r = spawnSync('npx', ['vite', 'build', '--emptyOutDir', '--outDir', join(SAIDA, pasta)], {
    cwd: join(RAIZ, 'apps', pasta === 'sistema' ? 'web' : 'loja'),
    env: { ...process.env, DEMO_NAVEGADOR: '1', MSYS_NO_PATHCONV: '1', ...env },
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (r.status !== 0) {
    console.error(`falhou o build de ${pasta}`);
    process.exit(r.status ?? 1);
  }
}

console.log(`montando a demonstração em ${SAIDA} (endereço base ${base})`);
rmSync(SAIDA, { recursive: true, force: true });
mkdirSync(SAIDA, { recursive: true });

rodar('sistema', { BASE_DEMO: `${base}sistema/` });
rodar('loja', {});

const fotos = join(RAIZ, 'img', 'produtos');
if (existsSync(join(fotos, 'fotos.json'))) {
  mkdirSync(join(SAIDA, 'fotos-demo'), { recursive: true });
  cpSync(join(fotos, 'fotos.json'), join(SAIDA, 'fotos-demo', 'fotos.json'));
  cpSync(join(fotos, 'fotos'), join(SAIDA, 'fotos-demo', 'fotos'), { recursive: true });
} else {
  console.warn('aviso: img/produtos/fotos.json não existe; a demonstração fica sem fotos');
}

// Dados já semeados (vendas "de hoje" = dia do build; o workflow republica todo dia).
const g = spawnSync('npx', ['tsx', 'packages/api-navegador/scripts/gerar-banco.ts', join(SAIDA, 'banco-demo.json')], {
  cwd: RAIZ,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (g.status !== 0) {
  console.error('falhou a geração do banco da demonstração');
  process.exit(g.status ?? 1);
}

cpSync(join(RAIZ, 'deploy', 'github-pages', 'index.html'), join(SAIDA, 'index.html'));
cpSync(join(SAIDA, 'sistema', 'index.html'), join(SAIDA, '404.html'));
writeFileSync(join(SAIDA, '.nojekyll'), ''); // Pages não passa os arquivos pelo Jekyll
console.log('pronto: dist-pages/');
