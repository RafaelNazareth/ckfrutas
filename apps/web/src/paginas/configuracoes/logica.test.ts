import { describe, expect, it } from 'vitest';
import { checklistLoja, validarConfig, type ConfigLoja } from './logica.ts';

const BASE: ConfigLoja = {
  nome: 'CK Frutas',
  descricao: null,
  whatsapp: null,
  endereco: null,
  cidade: null,
  horario: null,
  cnpj: null,
  politicaTroca: null,
  pixChave: null,
  pixTipoChave: null,
  pixNomeRecebedor: null,
  retiradaAtiva: true,
  entregaAtiva: true,
  taxaEntregaFixaCentavos: null,
  pedidoMinimoCentavos: 0,
  entregaObservacao: null,
  atualizadoEm: '2026-12-08T10:00:00Z',
  gateway: 'pix-manual',
  pagamentos: ['PIX'],
};

describe('validarConfig', () => {
  it('aceita a configuração mínima', () => {
    expect(validarConfig(BASE)).toEqual({});
  });
  it('aponta nome vazio, WhatsApp curto e chave Pix inválida', () => {
    const e = validarConfig({ ...BASE, nome: ' ', whatsapp: '1234', pixChave: 'abc' });
    expect(Object.keys(e).sort()).toEqual(['nome', 'pixChave', 'whatsapp']);
  });
  it('aceita WhatsApp com máscara e com +55', () => {
    expect(validarConfig({ ...BASE, whatsapp: '(11) 98888-7777' })).toEqual({});
    expect(validarConfig({ ...BASE, whatsapp: '+55 11 98888-7777' })).toEqual({});
  });
  it('exige retirada ou entrega ligada', () => {
    expect(validarConfig({ ...BASE, retiradaAtiva: false, entregaAtiva: false }).entregaAtiva).toBeTruthy();
  });
});

describe('checklistLoja', () => {
  it('lista o que falta para o site vender', () => {
    const itens = checklistLoja(BASE);
    expect(itens.filter((i) => !i.feito).map((i) => i.id)).toEqual(['pix', 'whatsapp', 'endereco', 'horario', 'cnpj']);
    const completo = checklistLoja({
      ...BASE,
      pixChave: '12345678000195',
      whatsapp: '11988887777',
      endereco: 'Rua A',
      horario: '6h às 18h',
      cnpj: '12.345.678/0001-95',
    });
    expect(completo.every((i) => i.feito)).toBe(true);
  });
});
