import { describe, expect, it } from 'vitest';
import { ErroApi } from '../../api/cliente.ts';
import { LADO_FOTO, mensagemErroFoto, problemaNoArquivo, recorteQuadrado, TAMANHO_MAX_FOTO } from './foto.ts';

describe('recorteQuadrado', () => {
  it('foto deitada: corta as laterais, centraliza e reduz para 1000×1000', () => {
    expect(recorteQuadrado(4000, 3000)).toEqual({ x: 500, y: 0, lado: 3000, saida: LADO_FOTO, pequena: false });
  });

  it('foto em pé (celular): corta em cima e embaixo', () => {
    expect(recorteQuadrado(3024, 4032)).toEqual({ x: 0, y: 504, lado: 3024, saida: 1000, pequena: false });
  });

  it('já quadrada: só reduz', () => {
    expect(recorteQuadrado(1200, 1200)).toEqual({ x: 0, y: 0, lado: 1200, saida: 1000, pequena: false });
  });

  it('diferença ímpar: arredonda para baixo (pixel inteiro)', () => {
    expect(recorteQuadrado(1001, 1000)).toMatchObject({ x: 0, y: 0, lado: 1000 });
    expect(recorteQuadrado(1003, 1000)).toMatchObject({ x: 1, lado: 1000 });
  });

  it('foto menor que 1000: não amplia (ficaria borrada) e avisa quando é pequena demais', () => {
    expect(recorteQuadrado(800, 600)).toEqual({ x: 100, y: 0, lado: 600, saida: 600, pequena: false });
    expect(recorteQuadrado(300, 200)).toMatchObject({ lado: 200, saida: 200, pequena: true });
  });

  it('lado de saída configurável', () => {
    expect(recorteQuadrado(2000, 1000, 500)).toMatchObject({ x: 500, lado: 1000, saida: 500 });
  });

  it('dimensão inválida', () => {
    expect(() => recorteQuadrado(0, 100)).toThrow();
    expect(() => recorteQuadrado(Number.NaN, 100)).toThrow();
  });
});

describe('problemaNoArquivo', () => {
  it('aceita imagem comum', () => {
    expect(problemaNoArquivo({ type: 'image/jpeg', size: 3_000_000 })).toBeNull();
    expect(problemaNoArquivo({ type: 'image/heic', size: 3_000_000 })).toBeNull();
  });

  it('recusa o que não é imagem e arquivo gigante', () => {
    expect(problemaNoArquivo({ type: 'application/pdf', size: 10 })).toMatch(/foto/i);
    expect(problemaNoArquivo({ type: 'image/png', size: 60 * 1024 * 1024 })).toMatch(/grande/i);
    expect(problemaNoArquivo({ type: 'image/png', size: 0 })).toMatch(/vazio/i);
  });

  it('sem tipo informado (alguns celulares): deixa tentar abrir', () => {
    expect(problemaNoArquivo({ type: '', size: 1000 })).toBeNull();
  });
});

describe('mensagemErroFoto', () => {
  it('traduz respostas do servidor para a loja', () => {
    expect(mensagemErroFoto(new ErroApi(413, 'payload too large'))).toMatch(/2 MB/);
    expect(mensagemErroFoto(new ErroApi(415, 'unsupported'))).toMatch(/formato/i);
    expect(mensagemErroFoto(new ErroApi(403, 'sem permissão'))).toMatch(/administração/i);
    expect(mensagemErroFoto(new ErroApi(0, 'Sem conexão com o servidor.'))).toMatch(/internet/i);
    expect(mensagemErroFoto(new ErroApi(404, 'rota não encontrada'))).toMatch(/servidor/i);
  });

  it('erro de regra (400) usa o texto do servidor', () => {
    expect(mensagemErroFoto(new ErroApi(400, 'imagem corrompida'))).toBe('Imagem corrompida');
  });

  it('limite de tamanho exportado', () => {
    expect(TAMANHO_MAX_FOTO).toBe(2 * 1024 * 1024);
  });
});
