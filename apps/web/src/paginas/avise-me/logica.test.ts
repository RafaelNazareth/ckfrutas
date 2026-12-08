import { describe, expect, it } from 'vitest';
import { formatarWhatsApp, linkDoSite, linkWhatsAppAviso, semInteressado, type ListaAviseMe } from './logica.ts';

describe('linkDoSite', () => {
  it('usa VITE_SITE_URL quando definido', () => {
    expect(linkDoSite({ siteUrl: 'https://ckfrutas.com.br/', demo: false, baseUrl: '/', origem: 'https://sistema.ckfrutas.com.br' })).toBe('https://ckfrutas.com.br/');
  });
  it('na demonstração do GitHub Pages aponta para a pasta loja/ ao lado do sistema', () => {
    expect(linkDoSite({ demo: true, baseUrl: '/repo/sistema/', origem: 'https://fulano.github.io' })).toBe('https://fulano.github.io/repo/loja/');
  });
  it('deduz o domínio da loja a partir de sistema.<domínio>', () => {
    expect(linkDoSite({ demo: false, baseUrl: '/', origem: 'https://sistema.ckfrutas.com.br' })).toBe('https://ckfrutas.com.br/');
  });
  it('sem como saber (localhost): null', () => {
    expect(linkDoSite({ siteUrl: '', demo: false, baseUrl: '/', origem: 'http://localhost:5173' })).toBeNull();
  });
});

describe('mensagem e lista', () => {
  const ana = { id: 'a1', nome: 'Ana Souza', whatsapp: '11988887777', criadoEm: '2026-12-01T12:00:00.000Z' };

  it('link wa.me com o texto pronto', () => {
    const link = linkWhatsAppAviso('Morango', ana, 'https://ckfrutas.com.br/');
    expect(link.startsWith('https://wa.me/5511988887777?text=')).toBe(true);
    expect(decodeURIComponent(link.split('text=')[1]!)).toBe('Oi Ana! O Morango chegou na CK Frutas: https://ckfrutas.com.br/');
  });

  it('formata o telefone', () => {
    expect(formatarWhatsApp('11988887777')).toBe('(11) 98888-7777');
    expect(formatarWhatsApp('3133334444')).toBe('(31) 3333-4444');
  });

  it('semInteressado tira a pessoa e some com o produto que ficou vazio', () => {
    const lista: ListaAviseMe = {
      produtos: [
        { produtoId: 'm', nome: 'Morango', fotoUrl: null, voltou: true, interessados: [ana] },
        { produtoId: 'u', nome: 'Uva', fotoUrl: null, voltou: false, interessados: [{ ...ana, id: 'a2' }] },
      ],
      voltaram: 1,
    };
    const r = semInteressado(lista, 'a1');
    expect(r.produtos.map((p) => p.produtoId)).toEqual(['u']);
    expect(r.voltaram).toBe(0);
  });
});
