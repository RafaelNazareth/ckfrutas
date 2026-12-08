import { describe, expect, it } from 'vitest';
import { LimiteTaxa } from '../src/limiteTaxa.ts';

describe('LimiteTaxa', () => {
  it('libera até o máximo na janela, depois segura e diz quanto esperar', () => {
    let t = 0;
    const l = new LimiteTaxa(2, 60_000, { agora: () => t });
    expect(l.registrar('a').permitido).toBe(true);
    t = 10_000;
    expect(l.registrar('a').permitido).toBe(true);
    t = 20_000;
    expect(l.registrar('a')).toEqual({ permitido: false, esperarSegundos: 40 });
    expect(l.registrar('b').permitido).toBe(true);
    t = 60_001;
    expect(l.registrar('a').permitido).toBe(true);
  });
});
