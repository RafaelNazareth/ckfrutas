// Servidor HTTP do spike: arquivos estáticos + API de sincronização + controles de simulação.
// Sem dependências. Uso: node server/server.mjs [porta]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { criarNucleo } from './nucleo.mjs';

const PUBLICO = fileURLToPath(new URL('../public/', import.meta.url));
const TIPOS = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

// modo de rede simulado: normal | offline | falha-apos-aplicar | lento
export function iniciarServidor({ porta = 5173, nucleo = criarNucleo() } = {}) {
  const sim = { modo: 'normal' };

  const servidor = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/_sim/')) return await simulacao(req, res, url);
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      return await estatico(res, url.pathname);
    } catch (e) {
      json(res, 500, { erro: e.message });
    }
  });

  async function api(req, res, url) {
    if (sim.modo === 'offline') return json(res, 503, { erro: 'offline simulado' });
    if (sim.modo === 'lento') await new Promise((r) => setTimeout(r, 3000));

    if (req.method === 'POST' && url.pathname === '/api/sync/push') {
      const corpo = await lerJson(req);
      const resposta = nucleo.push(corpo);
      if (sim.modo === 'falha-apos-aplicar') {
        // Aplica e "perde" a resposta: o caixa precisa reenviar sem duplicar.
        sim.modo = 'normal';
        return req.socket.destroy();
      }
      return json(res, 200, resposta);
    }
    if (req.method === 'GET' && url.pathname === '/api/sync/pull') {
      return json(res, 200, nucleo.pull(Number(url.searchParams.get('cursor') ?? 0)));
    }
    return json(res, 404, { erro: 'rota inexistente' });
  }

  async function simulacao(req, res, url) {
    if (req.method === 'GET' && url.pathname === '/api/_sim/estado') return json(res, 200, { ...nucleo.estado(), modo: sim.modo });
    if (req.method === 'POST' && url.pathname === '/api/_sim/rede') {
      sim.modo = (await lerJson(req)).modo;
      return json(res, 200, { modo: sim.modo });
    }
    if (req.method === 'POST' && url.pathname === '/api/_sim/pedido-online') {
      try {
        return json(res, 200, nucleo.criarPedidoOnline(await lerJson(req)));
      } catch (e) {
        return json(res, 409, { erro: e.message });
      }
    }
    return json(res, 404, { erro: 'rota inexistente' });
  }

  async function estatico(res, caminho) {
    const relativo = normalize(caminho === '/' ? 'index.html' : caminho.slice(1));
    if (relativo.startsWith('..')) return json(res, 403, { erro: 'proibido' });
    try {
      const conteudo = await readFile(join(PUBLICO, relativo));
      res.writeHead(200, { 'content-type': TIPOS[extname(relativo)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
      res.end(conteudo);
    } catch {
      json(res, 404, { erro: 'arquivo não encontrado' });
    }
  }

  return new Promise((resolve) => servidor.listen(porta, '127.0.0.1', () => resolve({ servidor, sim, nucleo, porta: servidor.address().port })));
}

function json(res, status, dados) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(dados));
}

async function lerJson(req) {
  let corpo = '';
  for await (const parte of req) corpo += parte;
  return corpo ? JSON.parse(corpo) : {};
}

if (process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1])) {
  const { porta } = await iniciarServidor({ porta: Number(process.argv[2] ?? 5173) });
  console.log(`Spike 01 rodando em http://localhost:${porta}`);
}
