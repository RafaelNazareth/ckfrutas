import { describe, expect, it } from 'vitest';
import { ICONE_CAIXA_MAX, ICONES_CAIXA, iconeCaixaValido, iniciaisProduto } from '../src/index.ts';

describe('teclas rápidas do caixa: ícone', () => {
  it('aceita emoji curto (inclusive os de dois códigos, como 🌶️) e recusa vazio ou longo', () => {
    expect(ICONE_CAIXA_MAX).toBe(8);
    expect(iconeCaixaValido('🍌')).toBe(true);
    expect(iconeCaixaValido('🌶️')).toBe(true);
    expect(iconeCaixaValido('')).toBe(false);
    expect(iconeCaixaValido('   ')).toBe(false);
    expect(iconeCaixaValido('banana-prata')).toBe(false);
  });

  it('todos os ícones sugeridos são válidos e não se repetem', () => {
    expect(ICONES_CAIXA.length).toBeGreaterThanOrEqual(30);
    expect(ICONES_CAIXA.every(iconeCaixaValido)).toBe(true);
    expect(new Set(ICONES_CAIXA).size).toBe(ICONES_CAIXA.length);
  });
});

describe('teclas rápidas do caixa: iniciais quando não há ícone', () => {
  it('duas palavras → primeira letra de cada; uma palavra → duas primeiras letras', () => {
    expect(iniciaisProduto('Banana prata')).toBe('BP');
    expect(iniciaisProduto('Melancia')).toBe('ME');
  });

  it('ignora "de/da/do", parênteses e números', () => {
    expect(iniciaisProduto('Caixa de tomate (20 kg)')).toBe('CT');
    expect(iniciaisProduto('Couve manteiga (maço)')).toBe('CM');
    expect(iniciaisProduto('Água de coco 1 L')).toBe('ÁC');
  });

  it('nome vazio vira "?"', () => {
    expect(iniciaisProduto('  ')).toBe('?');
  });
});
