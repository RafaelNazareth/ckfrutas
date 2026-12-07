import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarLoja, PEDIDO, PRODUTOS_EXEMPLO } from '../src/loja.mjs';
import { criarGatewaySimulado } from '../src/gateway-simulado.mjs';
import { traduzirStatus } from '../src/gateway-mercadopago.mjs';

function cenario() {
  const relogio = { t: new Date('2026-11-03T12:00:00-03:00').getTime() };
  const agora = () => new Date(relogio.t);
  const gateway = criarGatewaySimulado({ segredo: 's', agora });
  const loja = criarLoja({ gateway, agora, produtos: PRODUTOS_EXEMPLO, expiracaoPixMin: 30, folgaReservaMin: 5 });
  const avancarMin = (m) => { relogio.t += m * 60000; };
  return { loja, gateway, avancarMin };
}
const morango = (n) => ({ itens: [{ produto_id: 'p-morango', quantidade_mil: n * 1000 }] });

test('reserva impede que dois clientes comprem a mesma bandeja', async () => {
  const { loja } = cenario();
  await loja.criarPedido(morango(7));
  await assert.rejects(loja.criarPedido(morango(5)), /sem estoque/);
  assert.deepEqual(loja.estoque()['p-morango'], { saldo: 10, reservado: 7, disponivel: 3 });
});

test('preço vem do servidor, não do navegador', async () => {
  const { loja } = cenario();
  const p = await loja.criarPedido({ itens: [{ produto_id: 'p-morango', quantidade_mil: 1000, preco_unitario_centavos: 1 }] });
  assert.equal(p.total_centavos, 1290);
});

test('aprovação converte a reserva em baixa definitiva', async () => {
  const { loja, gateway } = cenario();
  const p = await loja.criarPedido(morango(3));
  await gateway.aprovar(p.pagamento.gateway_id, { enviarAviso: false });
  assert.equal(await loja.processarAviso({ avisoId: 'a1', gatewayId: p.pagamento.gateway_id }), 'PAGO');
  assert.deepEqual(loja.estoque()['p-morango'], { saldo: 7, reservado: 0, disponivel: 7 });
});

test('aviso repetido (mesmo id ou id diferente) não baixa estoque duas vezes', async () => {
  const { loja, gateway } = cenario();
  const p = await loja.criarPedido(morango(3));
  await gateway.aprovar(p.pagamento.gateway_id, { enviarAviso: false });
  await loja.processarAviso({ avisoId: 'a1', gatewayId: p.pagamento.gateway_id });
  assert.equal(await loja.processarAviso({ avisoId: 'a1', gatewayId: p.pagamento.gateway_id }), 'AVISO_DUPLICADO');
  assert.equal(await loja.processarAviso({ avisoId: 'a2', gatewayId: p.pagamento.gateway_id }), 'JA_PROCESSADO');
  assert.equal(loja.estoque()['p-morango'].saldo, 7);
  assert.equal(loja.movimentos().length, 1);
});

test('aviso com pagamento ainda pendente não muda nada (o servidor consulta o gateway)', async () => {
  const { loja } = cenario();
  const p = await loja.criarPedido(morango(2));
  assert.equal(await loja.processarAviso({ avisoId: 'falso', gatewayId: p.pagamento.gateway_id }), 'SEM_MUDANCA');
  assert.equal(loja.pedido(p.id).status, PEDIDO.AGUARDANDO_PAGAMENTO);
});

test('reserva expira e devolve o estoque', async () => {
  const { loja, avancarMin } = cenario();
  const p = await loja.criarPedido(morango(4));
  avancarMin(34);
  assert.deepEqual(loja.expirarReservas(), []);
  avancarMin(2);
  assert.deepEqual(loja.expirarReservas(), [p.id]);
  assert.equal(loja.pedido(p.id).status, PEDIDO.EXPIRADO);
  assert.equal(loja.estoque()['p-morango'].disponivel, 10);
});

test('pagamento aprovado após a reserva expirar: re-reserva se ainda houver estoque', async () => {
  const { loja, gateway, avancarMin } = cenario();
  const p = await loja.criarPedido(morango(4));
  avancarMin(40);
  loja.expirarReservas();
  await gateway.aprovar(p.pagamento.gateway_id, { enviarAviso: false });
  assert.equal(await loja.processarAviso({ avisoId: 'x', gatewayId: p.pagamento.gateway_id }), 'PAGO');
  assert.equal(loja.estoque()['p-morango'].saldo, 6);
});

test('pagamento aprovado após expirar e sem estoque: vira conflito para estorno/contato', async () => {
  const { loja, gateway, avancarMin } = cenario();
  const p1 = await loja.criarPedido(morango(8));
  avancarMin(40);
  loja.expirarReservas();
  await loja.criarPedido(morango(9)); // outro cliente reservou nesse meio-tempo
  await gateway.aprovar(p1.pagamento.gateway_id, { enviarAviso: false });
  assert.equal(await loja.processarAviso({ avisoId: 'y', gatewayId: p1.pagamento.gateway_id }), 'CONFLITO');
  assert.equal(loja.pedido(p1.id).status, PEDIDO.PAGO_SEM_ESTOQUE);
  assert.equal(loja.conflitos()[0].tipo, 'PAGO_SEM_ESTOQUE');
  assert.equal(loja.estoque()['p-morango'].saldo, 10, 'não baixou estoque inexistente');
});

test('reconciliação encontra pagamento cujo webhook se perdeu', async () => {
  const { loja, gateway } = cenario();
  const p = await loja.criarPedido(morango(1));
  await gateway.aprovar(p.pagamento.gateway_id, { enviarAviso: false }); // webhook nunca chega
  assert.deepEqual(await loja.reconciliar(), { [p.id]: 'PAGO' });
});

test('mapeamento conservador de status do Mercado Pago', () => {
  assert.equal(traduzirStatus({ status: 'processed', status_detail: 'accredited' }), 'APROVADO');
  assert.equal(traduzirStatus({ status: 'action_required', status_detail: 'waiting_transfer' }), 'PENDENTE');
  assert.equal(traduzirStatus({ status: 'expired' }), 'EXPIRADO');
  assert.equal(traduzirStatus({ status: 'algo_novo' }), 'PENDENTE');
});
