// Fluxo HTTP completo com o gateway simulado: pedido → Pix → webhook assinado → pago.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { iniciarServidor } from '../src/server.mjs';

let ctx;
let base;
before(async () => {
  ctx = await iniciarServidor({ porta: 0, env: {} });
  base = `http://127.0.0.1:${ctx.porta}`;
});
after(() => ctx.servidor.close());

const post = (caminho, corpo) => fetch(base + caminho, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo ?? {}) });

test('pedido pago via webhook assinado', async () => {
  const r = await post('/api/pedidos', { itens: [{ produto_id: 'p-banana', quantidade_mil: 2500 }] });
  assert.equal(r.status, 201);
  const pedido = await r.json();
  assert.equal(pedido.total_centavos, 1998); // 2,5 kg × R$ 7,99 = 19,975 → 19,98
  assert.ok(pedido.pagamento.qr_code);

  await post(`/api/_sim/aprovar/${pedido.pagamento.gateway_id}`);
  const depois = await (await fetch(`${base}/api/pedidos/${pedido.id}`)).json();
  assert.equal(depois.status, 'PAGO');
  const estado = await (await fetch(`${base}/api/_sim/estado`)).json();
  assert.equal(estado.estoque['p-banana'].saldo, 27.5);
  assert.equal(estado.registro.at(-1).assinatura, 'ok');
});

test('webhook com assinatura falsa é recusado e não altera nada', async () => {
  const pedido = await (await post('/api/pedidos', { itens: [{ produto_id: 'p-morango', quantidade_mil: 1000 }] })).json();
  const r = await fetch(`${base}/webhooks/mercadopago?data.id=${pedido.pagamento.gateway_id}&type=order`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-request-id': 'r-x', 'x-signature': `ts=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}` },
    body: JSON.stringify({ id: 'falso', data: { id: pedido.pagamento.gateway_id } }),
  });
  assert.equal(r.status, 401);
  assert.equal((await (await fetch(`${base}/api/pedidos/${pedido.id}`)).json()).status, 'AGUARDANDO_PAGAMENTO');
});

test('carrinho acima do estoque recebe 409', async () => {
  const r = await post('/api/pedidos', { itens: [{ produto_id: 'p-morango', quantidade_mil: 50000 }] });
  assert.equal(r.status, 409);
});
