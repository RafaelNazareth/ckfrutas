import { test } from 'node:test';
import assert from 'node:assert/strict';
import { digitoEan13, ean13Valido, lerEtiquetaBalanca, montarEtiquetaBalanca } from '../public/lib/balanca.mjs';

test('dígito verificador EAN-13', () => {
  assert.equal(digitoEan13('789100000001'), '4');
  assert.ok(ean13Valido('4006381333931')); // EAN-13 real de referência
  assert.ok(ean13Valido('7891000000014'));
  assert.ok(!ean13Valido('7891000000013'));
});

test('etiqueta de balança com peso embutido (layout 2 PPPPP VVVVV D)', () => {
  const codigo = montarEtiquetaBalanca('00001', 1350);
  assert.equal(codigo.length, 13);
  assert.deepEqual(lerEtiquetaBalanca(codigo), { codigoProduto: '00001', quantidadeMil: 1350 });
});

test('etiqueta com preço embutido e código de produto de 4 dígitos', () => {
  const config = { prefixo: '2', digitosProduto: 4, digitosValor: 5, tipoValor: 'preco' };
  const codigo = montarEtiquetaBalanca('0001', 1079, config);
  assert.deepEqual(lerEtiquetaBalanca(codigo, config), { codigoProduto: '0001', precoTotalCentavos: 1079 });
});

test('código comum ou com verificador errado não é etiqueta de balança', () => {
  assert.equal(lerEtiquetaBalanca('7891000000014'), null);
  assert.equal(lerEtiquetaBalanca('2000010135000'), null);
});
