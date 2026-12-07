import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarNucleo } from '../server/nucleo.mjs';

let seq = 0;
function venda(itens, extra = {}) {
  seq++;
  return {
    id: `op-${seq}`, dispositivo_id: 'pc-1', sequencia: seq, tipo: 'VENDA_CONCLUIDA', versao_schema: 1,
    ocorrido_em: new Date().toISOString(), payload: { venda_id: `v-${seq}`, itens }, ...extra,
  };
}

test('mesma operação enviada duas vezes baixa o estoque uma vez só', () => {
  seq = 0;
  const n = criarNucleo();
  const op = venda([{ produto_id: 'p-banana', quantidade_mil: 1350 }]);
  assert.equal(n.push({ operacoes: [op] }).resultados[0].status, 'APLICADA');
  assert.equal(n.push({ operacoes: [op] }).resultados[0].status, 'JA_APLICADA');
  assert.equal(n.estado().saldos['p-banana'], 28.65);
  assert.equal(n.estado().vendas, 1);
});

test('venda offline que deixa o estoque negativo é aplicada e gera conflito', () => {
  seq = 0;
  const n = criarNucleo();
  n.criarPedidoOnline({ produto_id: 'p-abacaxi', quantidade_mil: 8000 }); // site vendeu 8 de 10
  const r = n.push({ operacoes: [venda([{ produto_id: 'p-abacaxi', quantidade_mil: 5000 }])] }).resultados[0];
  assert.equal(r.status, 'APLICADA');
  assert.equal(r.conflitos[0].tipo, 'ESTOQUE_NEGATIVO');
  assert.equal(n.estado().saldos['p-abacaxi'], -3);
});

test('site não vende além do saldo central', () => {
  const n = criarNucleo();
  assert.throws(() => n.criarPedidoOnline({ produto_id: 'p-abacaxi', quantidade_mil: 11000 }), /sem estoque/);
});

test('rejeita quantidade fracionada em produto vendido por unidade, e a resposta é estável', () => {
  seq = 0;
  const n = criarNucleo();
  const op = venda([{ produto_id: 'p-abacaxi', quantidade_mil: 1500 }]);
  const r1 = n.push({ operacoes: [op] }).resultados[0];
  assert.equal(r1.status, 'REJEITADA');
  assert.match(r1.motivo, /inteira/);
  assert.equal(n.push({ operacoes: [op] }).resultados[0].status, 'JA_APLICADA');
  assert.equal(n.estado().saldos['p-abacaxi'], 10);
});

test('lacuna de sequência do dispositivo é sinalizada sem bloquear', () => {
  seq = 0;
  const n = criarNucleo();
  n.push({ operacoes: [venda([{ produto_id: 'p-suco', quantidade_mil: 1000 }])] });
  seq++; // pula a sequência 2
  const r = n.push({ operacoes: [venda([{ produto_id: 'p-suco', quantidade_mil: 1000 }])] }).resultados[0];
  assert.equal(r.status, 'APLICADA');
  assert.equal(r.conflitos[0].tipo, 'LACUNA_SEQUENCIA');
});

test('pull por cursor devolve só o que mudou depois', () => {
  seq = 0;
  const n = criarNucleo();
  const inicial = n.pull(0);
  assert.ok(inicial.mudancas.some((m) => m.tipo === 'PRODUTO'));
  n.push({ operacoes: [venda([{ produto_id: 'p-maca', quantidade_mil: 500 }])] });
  const depois = n.pull(inicial.cursor);
  assert.deepEqual(depois.mudancas.map((m) => m.tipo), ['SALDO']);
  assert.equal(depois.mudancas[0].dados.quantidade_mil, 19500);
});
