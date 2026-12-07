import { describe, expect, it } from 'vitest';
import { CHAVE_TEMA, escolherTema, outroTema } from './tema.ts';

describe('tema claro/escuro', () => {
  it('usa a escolha guardada no aparelho', () => {
    expect(escolherTema('escuro', false)).toBe('escuro');
    expect(escolherTema('claro', true)).toBe('claro');
  });
  it('sem escolha (ou valor estranho), segue o sistema operacional', () => {
    expect(escolherTema(null, true)).toBe('escuro');
    expect(escolherTema(null, false)).toBe('claro');
    expect(escolherTema('roxo', true)).toBe('escuro');
  });
  it('alterna entre os dois', () => {
    expect(outroTema('claro')).toBe('escuro');
    expect(outroTema('escuro')).toBe('claro');
  });
  it('a chave é a mesma do sistema (mesmo endereço: a escolha vale para os dois)', () => {
    expect(CHAVE_TEMA).toBe('ckfrutas.tema');
  });
});
