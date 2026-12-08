import { afterEach, describe, expect, it } from 'vitest';
import { aplicarDadosLoja, LOJA, opcoesDoSite, taxaEntregaSite, textoPagamento } from './loja.ts';

const PADRAO = { ...LOJA };
afterEach(() => aplicarDadosLoja(PADRAO));

describe('dados da loja vindos do catálogo', () => {
  it('sem dados (catálogo de exemplo) mantém o padrão: Pix e cartão, retirada e entrega', () => {
    aplicarDadosLoja({ nome: 'CK Frutas' });
    expect(opcoesDoSite()).toEqual({ pix: true, cartao: true, retirada: true, entrega: true });
    expect(LOJA.whatsapp).toBeNull();
  });

  it('usa o que a loja preencheu', () => {
    aplicarDadosLoja({
      nome: 'CK Frutas',
      whatsapp: '11988887777',
      endereco: 'Rua A, 1',
      pagamentos: ['PIX'],
      retiradaAtiva: true,
      entregaAtiva: false,
      taxaEntregaCentavos: 700,
      pedidoMinimoCentavos: 2000,
    });
    expect(LOJA.whatsapp).toBe('11988887777');
    expect(opcoesDoSite()).toEqual({ pix: true, cartao: false, retirada: true, entrega: false });
    expect(taxaEntregaSite('ENTREGA')).toBe(700);
    expect(taxaEntregaSite('RETIRADA')).toBe(0);
    expect(LOJA.pedidoMinimoCentavos).toBe(2000);
  });

  it('sem taxa fixa usa a fórmula provisória', () => {
    aplicarDadosLoja({ nome: 'CK Frutas', taxaEntregaCentavos: null });
    expect(taxaEntregaSite('ENTREGA')).toBeGreaterThan(0);
  });
});

describe('texto das formas de pagamento', () => {
  it('com cartão: "Pix ou cartão" e o prazo padrão', () => {
    aplicarDadosLoja({ nome: 'CK Frutas' });
    expect(textoPagamento()).toBe('Pix ou cartão');
    expect(LOJA.prazoReservaMinutos).toBe(30);
  });

  it('só Pix (pix-manual): não promete cartão e usa o prazo do servidor', () => {
    aplicarDadosLoja({ nome: 'CK Frutas', pagamentos: ['PIX'], prazoReservaMinutos: 60 });
    expect(textoPagamento()).toBe('Pix');
    expect(opcoesDoSite().cartao).toBe(false);
    expect(LOJA.prazoReservaMinutos).toBe(60);
  });
});
