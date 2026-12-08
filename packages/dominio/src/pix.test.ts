import { describe, expect, it } from 'vitest';
import { crc16Pix, gerarBrCodePix, normalizarChavePix, tipoChavePix, txidDoPedido } from './pix.ts';
import { ErroValorInvalido } from './dinheiro.ts';

describe('crc16Pix (CRC-16/CCITT-FALSE)', () => {
  it('confere com o vetor padrão "123456789" → 29B1', () => {
    expect(crc16Pix('123456789')).toBe('29B1');
  });
});

describe('gerarBrCodePix', () => {
  it('reproduz o exemplo do Manual de Padrões do Pix (BCB), sem valor', () => {
    expect(
      gerarBrCodePix({
        chave: '123e4567-e12b-12d1-a456-426655440000',
        nomeRecebedor: 'Fulano de Tal',
        cidade: 'BRASILIA',
      }),
    ).toBe(
      '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D',
    );
  });

  it('inclui o valor (campo 54) com ponto e duas casas e o txid', () => {
    const codigo = gerarBrCodePix({
      chave: '+5511988887777',
      nomeRecebedor: 'CK Frutas',
      cidade: 'São Paulo',
      valorCentavos: 12345,
      txid: 'PEDIDO42',
    });
    expect(codigo).toContain('5406123.45');
    expect(codigo).toContain('0508PEDIDO42');
    // Sem acento no nome/cidade (o padrão aceita só ASCII).
    expect(codigo).toContain('6009Sao Paulo');
    expect(codigo).toContain('5909CK Frutas');
    // CRC confere com o resto do texto.
    expect(codigo.slice(-4)).toBe(crc16Pix(codigo.slice(0, -4)));
  });

  it('corta nome (25) e cidade (15) no limite do padrão', () => {
    const codigo = gerarBrCodePix({
      chave: 'loja@ckfrutas.com.br',
      nomeRecebedor: 'Distribuidora de Frutas CK Muito Grande Ltda',
      cidade: 'Sao Jose dos Campos do Norte',
    });
    expect(codigo).toContain('5925Distribuidora de Frutas C');
    expect(codigo).toContain('6015Sao Jose dos Ca');
  });

  it('recusa valor zero ou negativo e chave vazia', () => {
    expect(() => gerarBrCodePix({ chave: 'x@y.com', nomeRecebedor: 'A', cidade: 'B', valorCentavos: 0 })).toThrow(ErroValorInvalido);
    expect(() => gerarBrCodePix({ chave: ' ', nomeRecebedor: 'A', cidade: 'B' })).toThrow(ErroValorInvalido);
  });
});

describe('chave Pix', () => {
  it('reconhece e normaliza os tipos', () => {
    expect(tipoChavePix('12.345.678/0001-95')).toBe('CNPJ');
    expect(normalizarChavePix('12.345.678/0001-95')).toBe('12345678000195');
    expect(tipoChavePix('123.456.789-09')).toBe('CPF');
    expect(tipoChavePix('(11) 98888-7777')).toBe('TELEFONE');
    expect(normalizarChavePix('(11) 98888-7777')).toBe('+5511988887777');
    expect(normalizarChavePix('+55 11 98888-7777')).toBe('+5511988887777');
    expect(tipoChavePix('Loja@CKFrutas.com.br')).toBe('EMAIL');
    expect(normalizarChavePix('Loja@CKFrutas.com.br')).toBe('loja@ckfrutas.com.br');
    expect(tipoChavePix('123e4567-e12b-12d1-a456-426655440000')).toBe('ALEATORIA');
  });

  it('recusa o que não é chave', () => {
    expect(() => normalizarChavePix('abc')).toThrow(ErroValorInvalido);
    expect(() => normalizarChavePix('123')).toThrow(ErroValorInvalido);
  });
});

describe('txidDoPedido', () => {
  it('só letras e números, até 25', () => {
    expect(txidDoPedido(42)).toBe('CKPEDIDO42');
    expect(txidDoPedido(123456)).toMatch(/^[A-Z0-9]{1,25}$/);
  });
});
