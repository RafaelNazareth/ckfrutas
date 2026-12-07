import { describe, expect, it } from 'vitest';
import type { Comprovante } from '../comprovante.ts';
import { Bobina, CORTAR, GAVETA, INICIAR, bobinaDeTeste, bobinaDoComprovante, codificar, par } from './escpos.ts';

const OPC = { colunas: 48, acentos: 'PC850', cortar: true } as const;

/** Procura uma sequência de bytes dentro de outra. */
function contem(tudo: Uint8Array, parte: readonly number[]): boolean {
  outer: for (let i = 0; i + parte.length <= tudo.length; i++) {
    for (let j = 0; j < parte.length; j++) if (tudo[i + j] !== parte[j]) continue outer;
    return true;
  }
  return false;
}

describe('codificar (Elgin i9, página de código PC850)', () => {
  it('acentos do português viram os bytes da PC850', () => {
    // Conferidos com Python: 'ç'.encode('cp850') etc.
    expect(codificar('çãéÇÃÉõúº', 'PC850')).toEqual([0x87, 0xc6, 0x82, 0x80, 0xc7, 0x90, 0xe4, 0xa3, 0xa7]);
  });
  it('sem acentos: tira o acento (para impressora configurada sem PC850)', () => {
    expect(String.fromCharCode(...codificar('Maçã Ação', 'SEM_ACENTO'))).toBe('Maca Acao');
  });
  it('o que a bobina não tem vira "?" (nunca byte de comando por engano)', () => {
    const b = codificar('a€b\x1b', 'PC850');
    expect(b).toEqual([0x61, 0x3f, 0x62, 0x3f]);
  });
});

describe('par (texto à esquerda, valor à direita)', () => {
  it('preenche com espaços até a largura', () => {
    expect(par('Total', 'R$ 10,00', 20)).toEqual(['Total       R$ 10,00']);
  });
  it('nome comprido: quebra e o valor fica na última linha', () => {
    const l = par('Banana prata climatizada de primeira qualidade', 'R$ 8,63', 24);
    expect(l.every((x) => x.length <= 24)).toBe(true);
    expect(l.at(-1)!.endsWith('R$ 8,63')).toBe(true);
    expect(l.join(' ').replace(/\s+/g, ' ')).toContain('Banana prata climatizada');
  });
});

describe('Bobina', () => {
  it('começa com ESC @ e a página de código; termina avançando e cortando', () => {
    const b = new Bobina(OPC).esquerda('oi').bytes();
    expect([...b.slice(0, INICIAR.length)]).toEqual([...INICIAR]);
    expect(contem(b, [0x1b, 0x74, 2])).toBe(true); // ESC t 2 = PC850
    expect([...b.slice(b.length - CORTAR.length)]).toEqual([...CORTAR]);
  });
  it('sem guilhotina: não manda o corte', () => {
    const b = new Bobina({ ...OPC, cortar: false }).esquerda('oi').bytes();
    expect(contem(b, CORTAR)).toBe(false);
  });
  it('linha nunca passa da largura (48 colunas na bobina de 80 mm)', () => {
    const t = new Bobina(OPC).esquerda('x'.repeat(120)).traco().linhas();
    expect(t.every((l) => l.length <= 48)).toBe(true);
    expect(t.at(-1)).toBe('-'.repeat(48));
  });
  it('letra grande (largura dupla) usa metade das colunas', () => {
    const t = new Bobina(OPC).par('TOTAL', 'R$ 27,61', { grande: true }).linhas();
    expect(t[0]!.length).toBe(24);
  });
});

const comprovante: Comprovante = {
  empresa: 'CK Frutas',
  numero: 42,
  quando: '2026-11-19T15:30:00.000Z',
  operador: 'Ana',
  cliente: 'Mercadinho São João',
  linhas: [
    { nome: 'Banana prata', conta: '1,235 kg × R$ 6,99/kg', valorCentavos: 863 },
    { nome: 'Maçã gala', conta: '2 un × R$ 6,99', valorCentavos: 1398 },
  ],
  subtotalCentavos: 2261,
  descontoCentavos: 0,
  totalCentavos: 2261,
  pagamentos: [{ rotulo: 'Fiado', valorCentavos: 2261 }],
  trocoCentavos: 0,
  fiado: true,
};

describe('comprovante na i9', () => {
  it('tem empresa, aviso de não fiscal, itens, total e linha de assinatura no fiado', () => {
    const t = bobinaDoComprovante(comprovante, OPC).linhas().join('\n');
    expect(t).toContain('CK Frutas');
    expect(t).toContain('não é documento fiscal');
    expect(t).toContain('Banana prata');
    expect(t).toMatch(/1,235 kg .* R\$\s8,63/);
    expect(t).toMatch(/TOTAL\s+R\$\s22,61/);
    expect(t).toContain('Cliente: Mercadinho São João');
    expect(t).toContain('Assinatura do cliente');
  });
  it('vias do fiado: cada uma diz de quem é', () => {
    expect(bobinaDoComprovante(comprovante, OPC, 'Via da loja').linhas().join('\n')).toContain('Via da loja');
  });
  it('acentos chegam em PC850 nos bytes', () => {
    const b = bobinaDoComprovante(comprovante, OPC).bytes();
    expect(contem(b, codificar('São João', 'PC850'))).toBe(true);
  });
});

describe('página de teste e gaveta', () => {
  it('página de teste mostra régua das colunas e os acentos', () => {
    const t = bobinaDeTeste(OPC).linhas();
    expect(t.some((l) => l === '123456789012345678901234567890123456789012345678')).toBe(true);
    expect(t.join('\n')).toContain('ÁÉÍÓÚ ÂÊÔ ÃÕ Ç');
  });
  it('gaveta: ESC p 0 com pulso (saída da gaveta da i9)', () => {
    expect([...GAVETA]).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa]);
  });
});

describe('fechamento de caixa na i9', () => {
  it('mesma conta da gaveta da tela: esperado, contado, diferença e as formas para conferir', async () => {
    const { bobinaDoFechamento } = await import('./escpos.ts');
    const s = {
      id: 's1',
      dispositivoId: 'd1',
      abertaEm: '2026-11-19T11:00:00.000Z',
      abertaPorNome: 'Ana',
      fundoCentavos: 10000,
      fechadaEm: '2026-11-19T21:00:00.000Z',
      fechadaPorNome: 'Ana',
      contadoCentavos: 14000,
      esperadoCentavos: 15000,
      observacao: null,
      movimentos: [{ id: 'm1', tipo: 'SANGRIA' as const, valorCentavos: 5000, motivo: 'banco', usuarioNome: 'Ana', criadoEm: '2026-11-19T15:00:00.000Z' }],
      resumo: {
        quantidadeVendas: 5,
        totalVendasCentavos: 20000,
        porForma: { DINHEIRO: 8000, PIX: 5000, CARTAO_DEBITO: 3000, CARTAO_CREDITO: 2000, FIADO: 2000 },
        porConta: [],
        gaveta: { fundoCentavos: 10000, vendasDinheiroCentavos: 8000, recebimentosFiadoDinheiroCentavos: 0, suprimentosCentavos: 2000, sangriasCentavos: 5000, esperadoCentavos: 15000 },
        diferenca: null,
      },
    };
    const t = bobinaDoFechamento(s, OPC).linhas().join('\n');
    expect(t).toContain('Fechamento de caixa');
    expect(t).toMatch(/= Esperado na gaveta\s+R\$\s150,00/);
    expect(t).toMatch(/Contado\s+R\$\s140,00/);
    expect(t).toContain('Falta R$');
    expect(t).toMatch(/Sangria · banco\s+R\$\s50,00/);
    expect(t).toMatch(/Pix\s+R\$\s50,00/);
    expect(t).toContain('Conferido por');
  });
});
