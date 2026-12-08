import { describe, expect, it } from 'vitest';
import { ErroValorInvalido } from './dinheiro.ts';
import { linkAvisoChegada, normalizarWhatsAppBr, textoAvisoChegada, validarPedidoAviso } from './aviseMe.ts';

describe('normalizarWhatsAppBr', () => {
  it.each([
    ['(11) 98888-7777', '11988887777'],
    ['11 98888 7777', '11988887777'],
    ['+55 (31) 99999-0000', '31999990000'],
    ['5531999990000', '31999990000'],
    ['(31) 3333-4444', '3133334444'], // fixo com WhatsApp Business
  ])('%s → %s', (entrada, esperado) => {
    expect(normalizarWhatsAppBr(entrada)).toBe(esperado);
  });

  it.each([
    ['vazio', ''],
    ['curto', '9888-7777'],
    ['longo demais', '119888877771'],
    ['DDD com zero', '(01) 98888-7777'],
    ['DDD 10', '(10) 98888-7777'],
    ['celular sem o 9', '(11) 88888-7777'],
    ['fixo começando com 0', '(11) 0888-7777'],
    ['tudo igual', '(11) 11111-1111'],
  ])('recusa %s', (_n, entrada) => {
    expect(() => normalizarWhatsAppBr(entrada)).toThrow(ErroValorInvalido);
  });
});

describe('validarPedidoAviso', () => {
  const base = { produtoId: 'p1', nome: '  Ana  Souza ', whatsapp: '(11) 98888-7777', aceite: true };

  it('normaliza nome (espaços) e telefone', () => {
    expect(validarPedidoAviso(base)).toEqual({ produtoId: 'p1', nome: 'Ana Souza', whatsapp: '11988887777' });
  });

  it.each([
    ['sem aceite', { ...base, aceite: false }],
    ['aceite como texto', { ...base, aceite: 'sim' }],
    ['nome vazio', { ...base, nome: '   ' }],
    ['nome longo', { ...base, nome: 'a'.repeat(61) }],
    ['nome com link', { ...base, nome: 'Promo https://golpe.com' }],
    ['sem produto', { ...base, produtoId: '' }],
    ['telefone inválido', { ...base, whatsapp: '123' }],
    ['corpo nulo', null],
  ])('recusa %s', (_n, corpo) => {
    expect(() => validarPedidoAviso(corpo)).toThrow(ErroValorInvalido);
  });
});

describe('mensagem pronta do WhatsApp', () => {
  it('texto com primeiro nome, produto e link', () => {
    expect(textoAvisoChegada({ nome: 'Ana Souza', produto: 'Morango', linkSite: 'https://ckfrutas.com.br/' })).toBe(
      'Oi Ana! O Morango chegou na CK Frutas: https://ckfrutas.com.br/',
    );
  });

  it('sem link do site, termina no nome da loja', () => {
    expect(textoAvisoChegada({ nome: 'Ana', produto: 'Morango', linkSite: null })).toBe('Oi Ana! O Morango chegou na CK Frutas!');
  });

  it('link wa.me com 55 e o texto codificado', () => {
    expect(linkAvisoChegada({ whatsapp: '11988887777', nome: 'Ana', produto: 'Uva & cia', linkSite: null })).toBe(
      `https://wa.me/5511988887777?text=${encodeURIComponent('Oi Ana! O Uva & cia chegou na CK Frutas!')}`,
    );
  });
});
