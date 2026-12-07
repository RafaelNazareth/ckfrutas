import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assinar, montarManifesto, validarAssinatura } from '../src/assinatura-mp.mjs';

const segredo = 'segredo-teste';

test('manifesto no formato id;request-id;ts e data.id alfanumérico em minúsculas', () => {
  assert.equal(montarManifesto({ dataId: 'ORD01ABC', requestId: 'r-1', ts: '1700000000' }), 'id:ord01abc;request-id:r-1;ts:1700000000;');
});

test('assinatura correta é aceita', () => {
  const header = assinar({ dataId: '123', requestId: 'r-1', segredo });
  assert.deepEqual(validarAssinatura({ header, requestId: 'r-1', dataId: '123', segredo }), { valida: true });
});

test('qualquer campo adulterado invalida', () => {
  const header = assinar({ dataId: '123', requestId: 'r-1', segredo });
  assert.equal(validarAssinatura({ header, requestId: 'r-1', dataId: '124', segredo }).valida, false);
  assert.equal(validarAssinatura({ header, requestId: 'r-2', dataId: '123', segredo }).valida, false);
  assert.equal(validarAssinatura({ header, requestId: 'r-1', dataId: '123', segredo: 'outro' }).valida, false);
});

test('header ausente ou malformado é recusado', () => {
  assert.equal(validarAssinatura({ header: undefined, requestId: 'r', dataId: '1', segredo }).valida, false);
  assert.equal(validarAssinatura({ header: 'ts=1,v1=zz', requestId: 'r', dataId: '1', segredo }).valida, false);
});

test('aviso antigo (replay) é recusado', () => {
  const ts = String(Math.floor(Date.now() / 1000) - 3600);
  const header = assinar({ dataId: '1', requestId: 'r', segredo, ts });
  assert.match(validarAssinatura({ header, requestId: 'r', dataId: '1', segredo }).motivo, /tolerância/);
});
