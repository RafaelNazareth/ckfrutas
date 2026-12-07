import { describe, expect, it } from 'vitest';
import { balancaPronta, confirmarPesoDaBalanca, indicadorBalanca, pesoAoVivo, pesoConfirmavel, textoSituacao } from './apresentacao.ts';

describe('indicador da balança na barra do caixa', () => {
  it('sem balança configurada: não aparece', () => {
    expect(indicadorBalanca('NENHUMA', { conexao: 'DESLIGADA' })).toBeNull();
  });
  it('conectada / simulada / desconectada', () => {
    expect(indicadorBalanca('SERIAL', { conexao: 'CONECTADA' })).toEqual({ nivel: 'ok', texto: 'Balança' });
    expect(indicadorBalanca('SIMULADA', { conexao: 'CONECTADA' })).toEqual({ nivel: 'ok', texto: 'Balança simulada' });
    expect(indicadorBalanca('SERIAL', { conexao: 'PERDIDA' })).toEqual({ nivel: 'alerta', texto: 'Balança desconectada' });
    expect(indicadorBalanca('SERIAL', { conexao: 'SEM_RESPOSTA' })?.texto).toBe('Balança não responde');
  });
  it('só está pronta conectada e respondendo', () => {
    expect(balancaPronta('SERIAL', { conexao: 'CONECTADA' })).toBe(true);
    expect(balancaPronta('SERIAL', { conexao: 'SEM_RESPOSTA' })).toBe(false);
    expect(balancaPronta('NENHUMA', { conexao: 'CONECTADA' })).toBe(false);
  });
});

describe('peso ao vivo e Enter', () => {
  it('Enter com peso estável inclui', () => {
    expect(confirmarPesoDaBalanca({ tipo: 'ESTAVEL', milesimos: 1235 })).toEqual({ tipo: 'INCLUIR', milesimos: 1235 });
  });
  it('Enter estabilizando: pede para aguardar', () => {
    expect(confirmarPesoDaBalanca({ tipo: 'ESTABILIZANDO', milesimos: 1200 })).toEqual({ tipo: 'ESPERAR', texto: 'Aguarde o peso estabilizar (ou digite o peso)' });
    expect(confirmarPesoDaBalanca(null).tipo).toBe('ESPERAR');
  });
  it('Enter com prato vazio, negativo ou sobrecarga: explica', () => {
    expect(confirmarPesoDaBalanca({ tipo: 'SEM_PESO' })).toEqual({ tipo: 'ESPERAR', texto: 'Coloque o produto na balança' });
    expect(confirmarPesoDaBalanca({ tipo: 'SOBRECARGA' })).toEqual({ tipo: 'ESPERAR', texto: 'Peso acima da capacidade da balança' });
    expect(confirmarPesoDaBalanca({ tipo: 'NEGATIVO' }).tipo).toBe('ESPERAR');
  });
  it('peso ao vivo só com número', () => {
    expect(pesoAoVivo({ tipo: 'ESTABILIZANDO', milesimos: 990 })).toBe(990);
    expect(pesoAoVivo({ tipo: 'SEM_PESO' })).toBeNull();
    expect(pesoConfirmavel({ tipo: 'ESTAVEL', milesimos: 0 })).toBeNull();
  });
  it('textos', () => {
    expect(textoSituacao({ tipo: 'ESTAVEL', milesimos: 1 })).toBe('Peso estável');
    expect(textoSituacao({ tipo: 'INSTAVEL' })).toBe('Estabilizando…');
  });
});
