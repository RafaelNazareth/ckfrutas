import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarOutbox, criarStorageMemoria, ErroRede, ESTADO, esperaExponencial } from '../public/lib/outbox.mjs';

function transporteFalso(respostas) {
  const chamadas = [];
  return {
    chamadas,
    async push(_dispositivo, ops) {
      chamadas.push(ops.map((o) => o.id));
      const proxima = respostas.shift() ?? 'ok';
      if (proxima === 'rede') throw new ErroRede('caiu');
      return { resultados: ops.map((o) => (proxima === 'rejeita' ? { id: o.id, status: 'REJEITADA', motivo: 'inválida' } : { id: o.id, status: 'APLICADA' })) };
    },
  };
}

test('operações registradas offline ficam pendentes, com sequência crescente', async () => {
  const storage = criarStorageMemoria();
  const outbox = criarOutbox({ storage, transporte: transporteFalso([]), dispositivoId: 'pc-1' });
  const a = await outbox.registrar('VENDA_CONCLUIDA', { n: 1 });
  const b = await outbox.registrar('VENDA_CONCLUIDA', { n: 2 });
  assert.equal(a.sequencia, 1);
  assert.equal(b.sequencia, 2);
  assert.deepEqual(await outbox.contar(), { PENDENTE: 2, ENVIANDO: 0, CONFIRMADA: 0, ERRO: 0 });
});

test('falha de rede devolve tudo para PENDENTE e o reenvio confirma', async () => {
  const storage = criarStorageMemoria();
  const transporte = transporteFalso(['rede', 'ok']);
  const outbox = criarOutbox({ storage, transporte, dispositivoId: 'pc-1' });
  await outbox.registrar('VENDA_CONCLUIDA', {});
  await assert.rejects(outbox.sincronizar(), ErroRede);
  assert.equal((await outbox.contar()).PENDENTE, 1);
  assert.equal(storage._todas()[0].tentativas, 1);
  await outbox.sincronizar();
  assert.equal((await outbox.contar()).CONFIRMADA, 1);
  assert.equal(transporte.chamadas.length, 2);
  assert.deepEqual(transporte.chamadas[0], transporte.chamadas[1], 'reenvia o mesmo id');
});

test('operação rejeitada vira ERRO visível e não é reenviada', async () => {
  const storage = criarStorageMemoria();
  const transporte = transporteFalso(['rejeita']);
  const outbox = criarOutbox({ storage, transporte, dispositivoId: 'pc-1' });
  await outbox.registrar('VENDA_CONCLUIDA', {});
  const resumo = await outbox.sincronizar();
  assert.equal(resumo.erros, 1);
  assert.equal(storage._todas()[0].estado, ESTADO.ERRO);
  await outbox.sincronizar();
  assert.equal(transporte.chamadas.length, 1);
});

test('app fechado durante o envio: ENVIANDO volta a PENDENTE ao reabrir', async () => {
  const storage = criarStorageMemoria();
  const op = await storage.adicionar({ id: 'x', estado: ESTADO.ENVIANDO, tentativas: 0 });
  const transporte = transporteFalso([]);
  const outbox = criarOutbox({ storage, transporte, dispositivoId: 'pc-1' });
  await outbox.sincronizar();
  assert.deepEqual(transporte.chamadas, [[op.id]]);
  assert.equal((await outbox.contar()).CONFIRMADA, 1);
});

test('chamadas simultâneas de sincronizar não enviam em dobro', async () => {
  const storage = criarStorageMemoria();
  const transporte = transporteFalso([]);
  const outbox = criarOutbox({ storage, transporte, dispositivoId: 'pc-1' });
  await outbox.registrar('VENDA_CONCLUIDA', {});
  await Promise.all([outbox.sincronizar(), outbox.sincronizar(), outbox.sincronizar()]);
  assert.equal(transporte.chamadas.length, 1);
});

test('lotes respeitam o tamanho e a ordem de sequência', async () => {
  const storage = criarStorageMemoria();
  const transporte = transporteFalso([]);
  const outbox = criarOutbox({ storage, transporte, dispositivoId: 'pc-1', tamanhoLote: 2 });
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push((await outbox.registrar('VENDA_CONCLUIDA', { i })).id);
  await outbox.sincronizar();
  assert.deepEqual(transporte.chamadas, [ids.slice(0, 2), ids.slice(2, 4), ids.slice(4)]);
});

test('espera exponencial com teto', () => {
  assert.equal(esperaExponencial(0), 2000);
  assert.equal(esperaExponencial(3), 16000);
  assert.equal(esperaExponencial(20), 60000);
});
