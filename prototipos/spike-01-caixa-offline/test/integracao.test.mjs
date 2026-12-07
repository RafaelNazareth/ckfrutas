// Fluxo ponta a ponta pela rede real (HTTP local): caixa offline → volta → resposta perdida → sem duplicidade.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { iniciarServidor } from '../server/server.mjs';
import { criarOutbox, criarStorageMemoria, criarTransporteHttp, ErroRede } from '../public/lib/outbox.mjs';

let ctx;
let base;
before(async () => {
  ctx = await iniciarServidor({ porta: 0 });
  base = `http://127.0.0.1:${ctx.porta}`;
});
after(() => ctx.servidor.close());

const item = (produto_id, quantidade_mil) => ({ venda_id: crypto.randomUUID(), itens: [{ produto_id, quantidade_mil }] });

test('vendas offline sincronizam quando a rede volta, mesmo com a resposta perdida', async () => {
  const storage = criarStorageMemoria();
  const outbox = criarOutbox({ storage, transporte: criarTransporteHttp(base), dispositivoId: 'pc-teste' });

  ctx.sim.modo = 'offline';
  await outbox.registrar('VENDA_CONCLUIDA', item('p-banana', 2000));
  await outbox.registrar('VENDA_CONCLUIDA', item('p-suco', 3000));
  await assert.rejects(outbox.sincronizar(), ErroRede);
  assert.equal((await outbox.contar()).PENDENTE, 2);

  // Rede volta, mas a resposta do servidor se perde depois de aplicar.
  ctx.sim.modo = 'falha-apos-aplicar';
  await assert.rejects(outbox.sincronizar(), ErroRede);
  assert.equal(ctx.nucleo.estado().vendas, 2, 'servidor aplicou');
  assert.equal((await outbox.contar()).PENDENTE, 2, 'caixa não sabe que aplicou');

  await outbox.sincronizar();
  assert.equal((await outbox.contar()).CONFIRMADA, 2);
  const estado = ctx.nucleo.estado();
  assert.equal(estado.vendas, 2, 'sem duplicidade');
  assert.equal(estado.saldos['p-banana'], 28);
  assert.equal(estado.saldos['p-suco'], 9);
});

test('pedido online durante o offline + venda no balcão → conflito registrado, nada perdido', async () => {
  const storage = criarStorageMemoria();
  const outbox = criarOutbox({ storage, transporte: criarTransporteHttp(base), dispositivoId: 'pc-teste-2' });

  ctx.sim.modo = 'offline';
  await outbox.registrar('VENDA_CONCLUIDA', item('p-abacaxi', 6000)); // balcão vende 6 sem internet
  const res = await fetch(`${base}/api/_sim/pedido-online`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ produto_id: 'p-abacaxi', quantidade_mil: 7000 }), // site vende 7 (saldo central ainda 10)
  });
  assert.equal(res.status, 200);

  ctx.sim.modo = 'normal';
  const resumo = await outbox.sincronizar();
  assert.equal(resumo.confirmadas, 1);
  assert.equal(resumo.conflitos[0].tipo, 'ESTOQUE_NEGATIVO');
  assert.equal(ctx.nucleo.estado().saldos['p-abacaxi'], -3);
});
