/**
 * Servidor estático que imita o GitHub Pages, para conferir `dist-pages/` no computador antes de publicar:
 * serve em http://localhost:4300<base>, responde 404.html para caminho que não existe (como o Pages).
 *
 *   node deploy/github-pages/servir.mjs /nome-do-repositorio/
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const PASTA = fileURLToPath(new URL('../../dist-pages/', import.meta.url));
let base = process.argv[2] ?? '/';
if (!base.endsWith('/')) base = `${base}/`;
const PORTA = Number(process.env.PORTA ?? 4300);

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
  '.webmanifest': 'application/manifest+json',
};

async function arquivo(caminho) {
  try {
    const s = await stat(caminho);
    if (s.isDirectory()) return arquivo(join(caminho, 'index.html'));
    return { caminho, dados: await readFile(caminho) };
  } catch {
    return null;
  }
}

createServer(async (req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let achado = null;
  if (url.startsWith(base)) achado = await arquivo(join(PASTA, normalize(url.slice(base.length))));
  if (!achado) {
    const nf = await arquivo(join(PASTA, '404.html'));
    res.writeHead(404, { 'content-type': TIPOS['.html'] });
    return res.end(nf?.dados ?? 'not found');
  }
  res.writeHead(200, { 'content-type': TIPOS[extname(achado.caminho)] ?? 'application/octet-stream' });
  res.end(achado.dados);
}).listen(PORTA, () => console.log(`demonstração em http://localhost:${PORTA}${base}`));
