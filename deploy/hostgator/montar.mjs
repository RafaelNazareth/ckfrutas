#!/usr/bin/env node
/**
 * Monta os pacotes para enviar ao HostGator (Plano M, cPanel). Ver docs/DEPLOY_HOSTGATOR.md.
 *
 *   node deploy/hostgator/montar.mjs --loja https://ckfrutas.com.br --sistema https://sistema.ckfrutas.com.br
 *
 * Gera em deploy/hostgator/saida/:
 *   frutas-api.zip    → extrair em /home/<usuário>/frutas-api   (API PHP, fora da pasta pública)
 *   public_html.zip   → extrair em /home/<usuário>/public_html   (loja online + /api)
 *   sistema_html.zip  → extrair na pasta do subdomínio do sistema (retaguarda + caixa + /api)
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync, execSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const aqui = join(raiz, 'deploy/hostgator');
const saida = join(aqui, 'saida');
const modelos = join(aqui, 'modelos');

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, l) => (a.startsWith('--') ? [...acc, [a.slice(2), l[i + 1]]] : acc), []),
);
const urlLoja = (args.loja ?? '').replace(/\/$/, '');
const urlSistema = (args.sistema ?? '').replace(/\/$/, '');
// --local sim: aceita http://127.0.0.1 (teste no PC com apps/api-php/dev/servir-site.php). Produção exige https.
const protocolo = args.local ? /^https?:\/\// : /^https:\/\//;
if (!protocolo.test(urlLoja) || !protocolo.test(urlSistema)) {
  console.error('uso: node deploy/hostgator/montar.mjs --loja https://SEU-DOMINIO --sistema https://sistema.SEU-DOMINIO');
  process.exit(1);
}

const rodar = (cmd, env = {}) => {
  console.log(`$ ${cmd}`);
  execSync(cmd, { cwd: raiz, stdio: 'inherit', env: { ...process.env, ...env } });
};

rmSync(saida, { recursive: true, force: true });
mkdirSync(saida, { recursive: true });

// 1) Telas. O sistema fala com /api do próprio subdomínio; a loja fala com a API do próprio domínio.
rodar('npm run build -w @frutas/web', { VITE_SITE_URL: urlLoja });
rodar('npm run build -w @frutas/loja', { VITE_API_URL: urlLoja });

/**
 * .htaccess do site com a CSP preenchida (achado infra-04): o hash de cada <script> embutido no index.html (o do
 * tema claro/escuro) é calculado AQUI, do arquivo que vai subir — muda a cada build, então nada de hash fixo.
 * O navegador troca CRLF por LF antes de calcular o hash: aqui também (no Windows o build sai com CRLF).
 * `conectar`: origens extras que o site chama (a loja chama a API pela URL configurada, ex.: www → domínio sem www).
 */
function htaccessDoSite(pasta, conectar) {
  const html = readFileSync(join(pasta, 'index.html'), 'utf8');
  const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => `'sha256-${createHash('sha256').update(m[1].replace(/\r\n?/g, '\n'), 'utf8').digest('base64')}'`);
  return readFileSync(join(modelos, 'site.htaccess'), 'utf8')
    .replaceAll('__SCRIPTS_EMBUTIDOS__', hashes.join(' '))
    .replaceAll('__CONECTAR__', conectar.join(' '));
}

function montarSite(nome, dist, conectar = []) {
  const pasta = join(saida, nome);
  cpSync(join(raiz, dist), pasta, { recursive: true });
  writeFileSync(join(pasta, '.htaccess'), htaccessDoSite(pasta, conectar));
  mkdirSync(join(pasta, 'api'), { recursive: true });
  copyFileSync(join(modelos, 'api.htaccess'), join(pasta, 'api/.htaccess'));
  copyFileSync(join(modelos, 'api-index.php'), join(pasta, 'api/index.php'));
  copyFileSync(join(modelos, 'api-instalar.php'), join(pasta, 'api/instalar.php'));
  return pasta;
}
montarSite('public_html', 'apps/loja/dist', [urlLoja]);
montarSite('sistema_html', 'apps/web/dist');

// 2) API PHP (sem config.php, sem dados de desenvolvimento).
const api = join(saida, 'frutas-api');
for (const p of ['src', 'migracoes', 'ferramentas', 'publico']) cpSync(join(raiz, 'apps/api-php', p), join(api, p), { recursive: true });
// Rotas de teste (/api/_teste/*) não vão para produção, nem como arquivo.
rmSync(join(api, 'src/Rotas/Teste.php'), { force: true });
copyFileSync(join(raiz, 'apps/api-php/config.exemplo.php'), join(api, 'config.exemplo.php'));
if (existsSync(join(raiz, 'apps/api-php/vendor'))) cpSync(join(raiz, 'apps/api-php/vendor'), join(api, 'vendor'), { recursive: true });
mkdirSync(join(api, 'dados'), { recursive: true });
// Nada da API pode ser servido diretamente, caso a pasta acabe dentro do public_html por engano.
writeFileSync(join(api, '.htaccess'), 'Require all denied\nDeny from all\n');
writeFileSync(join(api, 'dados/.htaccess'), 'Require all denied\nDeny from all\n');

// 3) Zips: no Windows, o tar.exe do próprio sistema (bsdtar) cria .zip; no Linux/Mac, o comando zip.
const tarWindows = 'C:\\Windows\\System32\\tar.exe';
for (const nome of ['frutas-api', 'public_html', 'sistema_html']) {
  const cwd = join(saida, nome);
  if (process.platform === 'win32') execFileSync(tarWindows, ['-a', '-c', '-f', `../${nome}.zip`, '.'], { cwd, stdio: 'inherit' });
  else execFileSync('zip', ['-qr', `../${nome}.zip`, '.'], { cwd, stdio: 'inherit' });
}
console.log(`\nPronto: ${saida}\n  frutas-api.zip, public_html.zip, sistema_html.zip — siga docs/DEPLOY_HOSTGATOR.md`);
