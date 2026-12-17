import { describe, expect, it } from 'vitest';
import { ErroValorInvalido } from './dinheiro.ts';
import {
  estoqueBaixado,
  proximosStatusDaLoja,
  reservaAtiva,
  taxaEntregaProvisoria,
  validarMudancaStatus,
  validarNovoPedido,
  type NovoPedidoOnline,
} from './pedidoOnline.ts';

const base: NovoPedidoOnline = {
  idempotencia: '0d3c1a2b-aaaa-bbbb-cccc-1234567890ab',
  cliente: { nome: 'Ana', telefone: '(11) 98888-7777' },
  entrega: { tipo: 'RETIRADA' },
  pagamento: 'PIX',
  itens: [{ produtoId: 'p1', quantidadeMilesimos: 1500 }],
};

describe('validarNovoPedido', () => {
  it('aceita pedido correto', () => {
    expect(() => validarNovoPedido(base)).not.toThrow();
    expect(() => validarNovoPedido({ ...base, entrega: { tipo: 'ENTREGA', endereco: 'Rua A, 1' } })).not.toThrow();
  });
  it.each([
    ['sem nome', { ...base, cliente: { nome: ' ', telefone: '11988887777' } }],
    ['telefone curto', { ...base, cliente: { nome: 'Ana', telefone: '9888' } }],
    ['entrega sem endereço', { ...base, entrega: { tipo: 'ENTREGA', endereco: '' } }],
    ['carrinho vazio', { ...base, itens: [] }],
    ['produto repetido', { ...base, itens: [base.itens[0]!, base.itens[0]!] }],
    [
      'mesmo produto com o id em caixa diferente',
      {
        ...base,
        itens: [
          { produtoId: '0d3c1a2b-aaaa-bbbb-cccc-1234567890ab', quantidadeMilesimos: 1000 },
          { produtoId: '0D3C1A2B-AAAA-BBBB-CCCC-1234567890AB', quantidadeMilesimos: 1000 },
        ],
      },
    ],
    ['quantidade zero', { ...base, itens: [{ produtoId: 'p1', quantidadeMilesimos: 0 }] }],
    ['quantidade quebrada', { ...base, itens: [{ produtoId: 'p1', quantidadeMilesimos: 1.5 }] }],
    ['pagamento fiado', { ...base, pagamento: 'FIADO' }],
    ['identificador que não é UUID (adivinhável)', { ...base, idempotencia: 'pedido-00000001' }],
  ])('recusa: %s', (_, p) => {
    expect(() => validarNovoPedido(p as NovoPedidoOnline)).toThrow(ErroValorInvalido);
  });
});

describe('status do pedido', () => {
  it('a loja segue a ordem conforme retirada ou entrega', () => {
    expect(proximosStatusDaLoja('PAGO', 'ENTREGA')).toEqual(['SEPARANDO', 'CANCELADO']);
    expect(proximosStatusDaLoja('SEPARANDO', 'ENTREGA')).toEqual(['A_CAMINHO', 'CANCELADO']);
    expect(proximosStatusDaLoja('SEPARANDO', 'RETIRADA')).toEqual(['PRONTO_RETIRADA', 'CANCELADO']);
    expect(proximosStatusDaLoja('ENTREGUE', 'RETIRADA')).toEqual([]);
  });
  it('a loja não marca como pago (isso vem do gateway)', () => {
    expect(() => validarMudancaStatus('AGUARDANDO_PAGAMENTO', 'PAGO', 'RETIRADA')).toThrow(ErroValorInvalido);
    expect(() => validarMudancaStatus('ENTREGUE', 'CANCELADO', 'RETIRADA')).toThrow(ErroValorInvalido);
  });
  it('reserva só esperando pagamento; baixa do pago em diante', () => {
    expect(reservaAtiva('AGUARDANDO_PAGAMENTO')).toBe(true);
    expect(reservaAtiva('PAGO')).toBe(false);
    expect(estoqueBaixado('PAGO')).toBe(true);
    expect(estoqueBaixado('CANCELADO')).toBe(false);
    expect(estoqueBaixado('EXPIRADO')).toBe(false);
  });
});

describe('taxaEntregaProvisoria', () => {
  it('retirada grátis; entrega usa a distância padrão', () => {
    expect(taxaEntregaProvisoria('RETIRADA')).toBe(0);
    expect(taxaEntregaProvisoria('ENTREGA')).toBe(1100); // 5,00 + 1,50 × 4 = 11,00
  });
});
