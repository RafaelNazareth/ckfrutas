import { describe, expect, it } from 'vitest';
import { RAJADA_VAZIA, fimDeLeituraSemEnter, pareceCodigoDeBarras, registrarTecla, teclaVaiParaOCampo } from './leitor.ts';
import { pesoDigitadoParaMilesimos } from './entrada.ts';

describe('pareceCodigoDeBarras (Elgin EL250: EAN-8, UPC-A, EAN-13, DUN-14)', () => {
  it('8 a 14 dígitos seguidos = código lido, nunca peso, quantidade ou dinheiro', () => {
    expect(pareceCodigoDeBarras('78912345')).toBe(true);
    expect(pareceCodigoDeBarras('7891234567895')).toBe(true);
    expect(pareceCodigoDeBarras(' 2900012012345 ')).toBe(true);
    expect(pareceCodigoDeBarras('17891234567892')).toBe(true);
  });
  it('números de digitação normal não são código', () => {
    expect(pareceCodigoDeBarras('1,350')).toBe(false);
    expect(pareceCodigoDeBarras('350g')).toBe(false);
    expect(pareceCodigoDeBarras('1234567')).toBe(false);
    expect(pareceCodigoDeBarras('100,00')).toBe(false);
    expect(pareceCodigoDeBarras('')).toBe(false);
  });
});

describe('peso digitado recusa código lido por engano', () => {
  it('EAN no campo de peso não vira 7,8 bilhões de kg', () => {
    expect(pesoDigitadoParaMilesimos('7891234567895')).toBeNull();
    expect(pesoDigitadoParaMilesimos('1,350')).toBe(1350);
  });
});

describe('leitura sem Enter (terminador "Nenhum" do EL250)', () => {
  /** Digita `texto` com `passo` ms entre as teclas, começando em `t0`. Devolve a rajada e o instante da última tecla. */
  function digitar(texto: string, passo: number, t0 = 1000) {
    let r = RAJADA_VAZIA;
    let t = t0;
    for (let i = 0; i < texto.length; i++) {
      t = t0 + i * passo;
      r = registrarTecla(r, t);
    }
    return { r, ultima: t };
  }
  it('leitor (teclas a cada ~5 ms) + silêncio = fim da leitura', () => {
    const { r, ultima } = digitar('7891234567895', 5);
    expect(fimDeLeituraSemEnter(r, '7891234567895', ultima + 120)).toBe(true);
  });
  it('ainda chegando teclas: espera', () => {
    const { r, ultima } = digitar('7891234567895', 5);
    expect(fimDeLeituraSemEnter(r, '7891234567895', ultima + 20)).toBe(false);
  });
  it('pessoa digitando (teclas a cada ~150 ms) nunca é enviada sozinha', () => {
    const { r, ultima } = digitar('12345678', 150);
    expect(fimDeLeituraSemEnter(r, '12345678', ultima + 500)).toBe(false);
  });
  it('código curto do livrinho rápido demais também não (só 8+ dígitos)', () => {
    const { r, ultima } = digitar('12', 5);
    expect(fimDeLeituraSemEnter(r, '12', ultima + 200)).toBe(false);
  });
  it('pausa longa reinicia a rajada (pessoa digitou devagar e depois o leitor leu)', () => {
    let r = registrarTecla(RAJADA_VAZIA, 0);
    r = registrarTecla(r, 2000);
    expect(r.teclas).toBe(1);
  });
});

describe('teclaVaiParaOCampo (foco perdido: o leitor "digita" na tela do caixa)', () => {
  const base = { algumModal: false, alvoEditavel: false, ctrl: false, alt: false, meta: false };
  it('dígito ou letra com o foco fora de campo vai para o campo de código', () => {
    expect(teclaVaiParaOCampo({ ...base, tecla: '7' })).toBe(true);
    expect(teclaVaiParaOCampo({ ...base, tecla: 'b' })).toBe(true);
  });
  it('não rouba teclas de outros campos, janelas, atalhos (Ctrl/Alt) nem teclas especiais', () => {
    expect(teclaVaiParaOCampo({ ...base, tecla: '7', alvoEditavel: true })).toBe(false);
    expect(teclaVaiParaOCampo({ ...base, tecla: '7', algumModal: true })).toBe(false);
    expect(teclaVaiParaOCampo({ ...base, tecla: 'c', ctrl: true })).toBe(false);
    expect(teclaVaiParaOCampo({ ...base, tecla: 'Enter' })).toBe(false);
    expect(teclaVaiParaOCampo({ ...base, tecla: 'F2' })).toBe(false);
    expect(teclaVaiParaOCampo({ ...base, tecla: ' ' })).toBe(false);
  });
});
