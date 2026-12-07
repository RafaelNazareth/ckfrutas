import { describe, expect, it } from 'vitest';
import { escolherEntre } from './porta.ts';

const porta = (usbVendorId: number, usbProductId: number, aberta = false) => ({ getInfo: () => ({ usbVendorId, usbProductId }), readable: aberta ? {} : null });

describe('porta da impressora entre as autorizadas', () => {
  it('acha a lembrada pelo fabricante/produto USB', () => {
    const i9 = porta(0x0fe6, 0x811e);
    expect(escolherEntre([porta(0x067b, 0x2303), i9], { usbVendorId: 0x0fe6, usbProductId: 0x811e })).toBe(i9);
  });
  it('nunca pega a porta aberta (é a da balança), mesmo se o adaptador for igual', () => {
    const balanca = porta(0x067b, 0x2303, true);
    const impressora = porta(0x067b, 0x2303);
    expect(escolherEntre([balanca, impressora], { usbVendorId: 0x067b, usbProductId: 0x2303 })).toBe(impressora);
  });
  it('sem porta lembrada: só se sobrar uma livre', () => {
    const livre = porta(1, 2);
    expect(escolherEntre([porta(3, 4, true), livre], null)).toBe(livre);
    expect(escolherEntre([porta(1, 2), porta(3, 4)], null)).toBeNull();
  });
  it('lembrada sumiu (impressora desligada): não manda para outra porta', () => {
    expect(escolherEntre([porta(1, 2)], { usbVendorId: 9, usbProductId: 9 })).toBeNull();
  });
});
