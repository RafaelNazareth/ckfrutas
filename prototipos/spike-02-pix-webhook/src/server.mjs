// Servidor do spike 02. Sem credenciais → gateway simulado. Com MP_ACCESS_TOKEN → Mercado Pago (sandbox).
// Variáveis: MP_ACCESS_TOKEN, MP_WEBHOOK_SECRET, URL_PUBLICA (URL do túnel, para o Mercado Pago alcançar o webhook).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { normalize } from 'node:path';
import { criarLoja, ErroPedido, PRODUTOS_EXEMPLO } from './loja.mjs';
import { validarAssinatura } from './assinatura-mp.mjs';
import { criarGatewaySimulado } from './gateway-simulado.mjs';
import { criarGatewayMercadoPago } from './gateway-mercadopago.mjs';

export async function iniciarServidor({ porta = 5174, env = process.env, agora = () => new Date() } = {}) {
  const segredo = env.MP_WEBHOOK_SECRET ?? 'segredo-do-spike';
  const real = Boolean(env.MP_ACCESS_TOKEN);
  const gateway = real ? criarGatewayMercadoPago({ accessToken: env.MP_ACCESS_TOKEN }) : criarGatewaySimulado({ segredo, agora });
  const loja = criarLoja({ gateway, agora, produtos: PRODUTOS_EXEMPLO });
  const registro = [];

  const servidor = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(await readFile(new URL('../public/index.html', import.meta.url)));
      }
      if (req.method === 'GET' && url.pathname === '/api/catalogo') return json(res, 200, loja.catalogo());
      if (req.method === 'POST' && url.pathname === '/api/pedidos') return json(res, 201, await loja.criarPedido(await lerJson(req)));
      if (req.method === 'GET' && url.pathname.startsWith('/api/pedidos/')) {
        const p = loja.pedido(url.pathname.split('/').pop());
        return p ? json(res, 200, p) : json(res, 404, { erro: 'pedido inexistente' });
      }
      if (req.method === 'POST' && url.pathname === '/webhooks/mercadopago') return await webhook(req, res, url);
      if (req.method === 'GET' && url.pathname === '/api/_sim/estado') {
        return json(res, 200, { modo: real ? 'mercadopago-sandbox' : 'simulado', estoque: loja.estoque(), conflitos: loja.conflitos(), registro: registro.slice(-20) });
      }
      if (req.method === 'POST' && url.pathname === '/api/_sim/reconciliar') return json(res, 200, await loja.reconciliar());
      if (req.method === 'POST' && url.pathname === '/api/_sim/expirar-reservas') return json(res, 200, loja.expirarReservas());
      if (!real && req.method === 'POST' && url.pathname.startsWith('/api/_sim/aprovar/')) {
        await gateway.aprovar(url.pathname.split('/').pop());
        return json(res, 200, { ok: true });
      }
      return json(res, 404, { erro: 'rota inexistente' });
    } catch (e) {
      return json(res, e instanceof ErroPedido ? e.status : 500, { erro: e.message });
    }
  });

  async function webhook(req, res, url) {
    const corpo = await lerJson(req);
    const dataId = url.searchParams.get('data.id') ?? corpo?.data?.id;
    const check = validarAssinatura({ header: req.headers['x-signature'], requestId: req.headers['x-request-id'], dataId, segredo, agoraMs: agora().getTime() });
    registro.push({ em: agora().toISOString(), dataId, assinatura: check.valida ? 'ok' : check.motivo });
    if (!check.valida) return json(res, 401, { erro: check.motivo });
    // Produção: responder 200 imediatamente e processar em fila. No spike, processa antes de responder.
    const resultado = await loja.processarAviso({ avisoId: corpo?.id ? String(corpo.id) : req.headers['x-request-id'], gatewayId: dataId });
    registro.at(-1).resultado = resultado;
    return json(res, 200, { resultado });
  }

  await new Promise((r) => servidor.listen(porta, '127.0.0.1', r));
  const portaReal = servidor.address().port;
  if (!real) gateway.definirUrlWebhook(`http://127.0.0.1:${portaReal}/webhooks/mercadopago`);
  // Rotina periódica de expiração (a cada 30 s).
  const rotina = setInterval(() => loja.expirarReservas(), 30000);
  servidor.on('close', () => clearInterval(rotina));
  return { servidor, porta: portaReal, loja, gateway, real };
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
  const { porta, real } = await iniciarServidor({ porta: Number(process.argv[2] ?? 5174) });
  console.log(`Spike 02 em http://localhost:${porta} — gateway: ${real ? 'Mercado Pago (sandbox)' : 'SIMULADO'}`);
}
