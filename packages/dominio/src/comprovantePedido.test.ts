import { describe, expect, it } from 'vitest';
import { htmlComprovantePedido, linhasComprovantePedido, AVISO_SEM_VALOR_FISCAL } from './comprovantePedido.ts';
import type { PedidoPublico } from './pedidoOnline.ts';

const pedido: PedidoPublico = {
  codigo: '01a2824f-58ba-74ae-a76b-1363421f9a61',
  numero: 12,
  criadoEm: '2026-12-17T13:05:00.000Z',
  status: 'PAGO',
  cliente: { nome: 'Maria <Teste>' },
  entrega: { tipo: 'ENTREGA', endereco: 'Rua das Laranjeiras, 123', taxaCentavos: 1100 },
  pagamento: 'PIX',
  itens: [
    { produtoId: 'a', nome: 'Banana prata', icone: null, unidade: 'KG', quantidadeMilesimos: 1500, precoUnitarioCentavos: 799, totalCentavos: 1199 },
    { produtoId: 'b', nome: 'Morango', icone: null, unidade: 'BANDEJA', quantidadeMilesimos: 2000, precoUnitarioCentavos: 900, totalCentavos: 1800 },
  ],
  subtotalCentavos: 2999,
  descontoCentavos: 300,
  cupom: 'BEMVINDO',
  totalCentavos: 3799,
  temItemPorPeso: true,
  reservaAte: null,
};

describe('comprovante do pedido do site (sem valor fiscal)', () => {
  it('traz o aviso no começo e no fim, número, itens, contas e pagamento', () => {
    const l = linhasComprovantePedido(pedido, 'CK Frutas');
    expect(l[0]).toBe(AVISO_SEM_VALOR_FISCAL);
    expect(l.at(-1)).toBe(AVISO_SEM_VALOR_FISCAL);
    expect(l).toContain('CK Frutas');
    expect(l).toContain('Pedido do site nº 12');
    expect(l.join('\n')).toContain('Banana prata');
    expect(l.join('\n')).toContain('1,500 kg × R$ 7,99 = R$ 11,99');
    expect(l.join('\n')).toContain('2 bdj × R$ 9,00 = R$ 18,00');
    expect(l).toContain('Desconto (BEMVINDO): − R$ 3,00');
    expect(l).toContain('Entrega: R$ 11,00');
    expect(l).toContain('TOTAL: R$ 37,99');
    expect(l).toContain('Pagamento: Pix');
    expect(l).toContain('Entrega em: Rua das Laranjeiras, 123');
  });

  it('retirada e sem desconto: não mostra linha de desconto', () => {
    const l = linhasComprovantePedido({ ...pedido, entrega: { tipo: 'RETIRADA', endereco: null, taxaCentavos: 0 }, descontoCentavos: 0, cupom: null, pagamento: 'CARTAO' }, 'CK Frutas');
    expect(l.join('\n')).not.toContain('Desconto');
    expect(l).toContain('Retirada na loja');
    expect(l).toContain('Pagamento: Cartão de crédito');
  });

  it('o HTML escapa o texto do cliente', () => {
    const h = htmlComprovantePedido(pedido, 'CK Frutas');
    expect(h).toContain('Maria &lt;Teste&gt;');
    expect(h).not.toContain('<Teste>');
    expect(h).toContain(AVISO_SEM_VALOR_FISCAL);
  });
});
