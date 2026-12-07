import { describe, expect, it } from 'vitest';
import { CHAVE_CONFIG_IMPRESSORA, CONFIG_IMPRESSORA_PADRAO, deveAbrirGaveta, deveImprimirSozinho, lerConfigImpressora, normalizarConfigImpressora, viasDaVenda } from './config.ts';

function armazenamentoFalso(inicial: Record<string, string> = {}) {
  const m = new Map(Object.entries(inicial));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe('configuração da impressora (Elgin i9, doc 26)', () => {
  it('padrão: pelo Windows (driver), 48 colunas, PC850, guilhotina, sem gaveta, sem imprimir sozinho', () => {
    expect(lerConfigImpressora(armazenamentoFalso())).toEqual(CONFIG_IMPRESSORA_PADRAO);
    expect(CONFIG_IMPRESSORA_PADRAO).toMatchObject({ modo: 'NAVEGADOR', colunas: 48, acentos: 'PC850', cortar: true, gaveta: 'NUNCA', automatica: 'NAO', viasFiado: 1 });
  });
  it('JSON quebrado ou valores estranhos voltam ao padrão', () => {
    expect(lerConfigImpressora(armazenamentoFalso({ [CHAVE_CONFIG_IMPRESSORA]: '{x' }))).toEqual(CONFIG_IMPRESSORA_PADRAO);
    expect(normalizarConfigImpressora({ modo: 'LASER', colunas: 99, baudRate: 7, viasFiado: 5 })).toMatchObject({ modo: 'NAVEGADOR', colunas: 48, baudRate: 9600, viasFiado: 1 });
  });
  it('imprimir sozinho: nunca, toda venda ou só fiado', () => {
    const c = CONFIG_IMPRESSORA_PADRAO;
    expect(deveImprimirSozinho({ ...c, automatica: 'NAO' }, true)).toBe(false);
    expect(deveImprimirSozinho({ ...c, automatica: 'SEMPRE' }, false)).toBe(true);
    expect(deveImprimirSozinho({ ...c, automatica: 'FIADO' }, false)).toBe(false);
    expect(deveImprimirSozinho({ ...c, automatica: 'FIADO' }, true)).toBe(true);
  });
  it('gaveta só abre na impressão direta (pelo Windows o navegador não manda o pulso)', () => {
    const d = { ...CONFIG_IMPRESSORA_PADRAO, modo: 'DIRETA' as const };
    expect(deveAbrirGaveta({ ...d, gaveta: 'DINHEIRO' }, ['DINHEIRO', 'PIX'])).toBe(true);
    expect(deveAbrirGaveta({ ...d, gaveta: 'DINHEIRO' }, ['PIX'])).toBe(false);
    expect(deveAbrirGaveta({ ...d, gaveta: 'SEMPRE' }, ['PIX'])).toBe(true);
    expect(deveAbrirGaveta({ ...d, gaveta: 'NUNCA' }, ['DINHEIRO'])).toBe(false);
    expect(deveAbrirGaveta({ ...CONFIG_IMPRESSORA_PADRAO, gaveta: 'SEMPRE' }, ['DINHEIRO'])).toBe(false);
  });
  it('fiado com 2 vias: cliente assina a da loja e leva a dele', () => {
    expect(viasDaVenda({ ...CONFIG_IMPRESSORA_PADRAO, viasFiado: 2 }, true)).toEqual(['Via do cliente', 'Via da loja']);
    expect(viasDaVenda({ ...CONFIG_IMPRESSORA_PADRAO, viasFiado: 2 }, false)).toEqual([undefined]);
    expect(viasDaVenda(CONFIG_IMPRESSORA_PADRAO, true)).toEqual([undefined]);
  });
});
