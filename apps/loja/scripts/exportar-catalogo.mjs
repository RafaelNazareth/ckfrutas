/**
 * Atualiza o catálogo de exemplo da demonstração (public/dados/catalogo.json) a partir da API,
 * junto com as fotos de demonstração (public/fotos/) e os créditos (public/dados/creditos-fotos.json).
 * Uso: API_URL=http://127.0.0.1:3400 npm run exportar-catalogo -w @frutas/loja
 * A rota é pública (GET /api/loja/catalogo): não precisa de login.
 *
 * Fotos: no GitHub Pages não há API para servir /api/loja/fotos/<id>, então cada produto aponta para o arquivo
 * local equivalente (img/produtos/fotos.json, por código curto). Sem foto local, fica sem foto (iniciais).
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const raiz = (c) => fileURLToPath(new URL(`../../../${c}`, import.meta.url));
const loja = (c) => fileURLToPath(new URL(`../${c}`, import.meta.url));

const api = (process.env.API_URL ?? 'http://127.0.0.1:3333').replace(/\/$/, '');
const r = await fetch(`${api}/api/loja/catalogo`);
if (!r.ok) {
  console.error(`Falhou: ${r.status} em ${api}/api/loja/catalogo`);
  process.exit(1);
}
const catalogo = await r.json();

const manifesto = existsSync(raiz('img/produtos/fotos.json')) ? JSON.parse(readFileSync(raiz('img/produtos/fotos.json'), 'utf8')) : [];
const porCodigo = new Map(manifesto.map((f) => [f.codigoCurto, f]));
mkdirSync(loja('public/fotos'), { recursive: true });

let comFoto = 0;
for (const p of catalogo.produtos) {
  const f = porCodigo.get(p.codigoCurto);
  if (f && existsSync(raiz(`img/produtos/fotos/${f.arquivo}`))) {
    copyFileSync(raiz(`img/produtos/fotos/${f.arquivo}`), loja(`public/fotos/${f.arquivo}`));
    p.fotoUrl = `./fotos/${f.arquivo}`;
    comFoto++;
  } else {
    p.fotoUrl = null;
  }
}

writeFileSync(loja('public/dados/catalogo.json'), JSON.stringify(catalogo, null, 1) + '\n');
writeFileSync(
  loja('public/dados/creditos-fotos.json'),
  JSON.stringify(
    manifesto.map(({ nome, autor, licenca, fonte }) => ({ nome, autor, licenca, fonte })),
    null,
    1,
  ) + '\n',
);
console.log(`${catalogo.produtos.length} produtos (${comFoto} com foto) gravados em public/dados/catalogo.json`);
