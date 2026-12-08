import { describe, expect, it } from 'vitest';
import type { Danfe } from '../../fiscal/danfe.ts';
import { bobinaDoDanfe, comandosQr } from './escpos.ts';

const danfe: Danfe = {
  aviso: 'NOTA DE TESTE — SEM VALOR FISCAL',
  emitente: ['CK Frutas Ltda', 'CNPJ: 11222333000181  IE: 110042490114'],
  titulo: 'DANFE NFC-e — Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica',
  itens: [{ descricao: 'Banana prata', detalhe: 'Cód. 12 · 1,235 KG x R$ 6,99', valorCentavos: 863 }],
  quantidadeItens: 1,
  totalProdutosCentavos: 863,
  descontoCentavos: 0,
  totalCentavos: 863,
  pagamentos: [{ rotulo: 'Dinheiro', valorCentavos: 1000 }],
  trocoCentavos: 137,
  consulta: 'Nota de teste: não existe na SEFAZ (não consulte).',
  chave: '3526 1211 2223 3300 0181 6500 1000 0001 2311 2345 6780',
  consumidor: 'CONSUMIDOR NÃO IDENTIFICADO',
  identificacao: 'NFC-e nº 000000007  Série 001  07/12/2026 12:01',
  protocolo: 'Protocolo de autorização: TESTE-7  07/12/2026 12:01',
  qrCode: 'CK FRUTAS - NFC-E DE TESTE - SEM VALOR FISCAL',
  cancelada: false,
};

const opcoes = { colunas: 48, acentos: 'PC850' as const, cortar: true };

describe('DANFE NFC-e na bobina', () => {
  it('aviso no começo e no fim, itens, troco, chave e QR', () => {
    const l = bobinaDoDanfe(danfe, opcoes).linhas();
    expect(l[0]).toBe('NOTA DE TESTE — SEM VALOR FISCAL');
    expect(l.at(-1)).toBe('NOTA DE TESTE — SEM VALOR FISCAL');
    expect(l).toContain('Banana prata');
    expect(l.some((x) => x.startsWith('Troco') && x.endsWith('1,37'))).toBe(true);
    expect(l.join(' ')).toContain(danfe.chave); // 54 caracteres: quebra em 2 linhas
    expect(l).toContain('[QR] CK FRUTAS - NFC-E DE TESTE - SEM VALOR FISCAL');
    expect(l.filter((x) => !x.startsWith('[QR]')).every((x) => x.length <= 48)).toBe(true);
  });

  it('bytes do QR nativo (GS ( k) dentro da bobina', () => {
    const qr = comandosQr('ABC');
    // guarda os dados: pL = 3 + 3 bytes, "1P0" e o texto
    const i = qr.indexOf(0x50);
    expect(qr.slice(i - 3, i + 6)).toEqual([6, 0, 0x31, 0x50, 0x30, 65, 66, 67, 0x1d]);
    const bytes = Array.from(bobinaDoDanfe(danfe, opcoes).bytes());
    const inicioQr = bytes.findIndex((b, n) => b === 0x1d && bytes[n + 1] === 0x28 && bytes[n + 2] === 0x6b);
    expect(inicioQr).toBeGreaterThan(0);
  });
});
