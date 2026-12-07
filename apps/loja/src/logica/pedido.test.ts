import { describe, expect, it } from 'vitest';
import { avancarDemo, criarPedidoDemo, etapasDoPedido, montarNovoPedido, mascaraTelefone, taxaPrevista, tempoParaPagar, validarDados, type DadosPedido } from './pedido.ts';
import type { ProdutoLoja } from './tipos.ts';

const banana: ProdutoLoja = {
  id: 'b', codigoCurto: 1, nome: 'Banana prata', categoria: 'Frutas', unidade: 'KG', fracionavel: true,
  precoCentavos: 699, icone: '🍌', fotoUrl: null, descricao: null, situacao: 'DISPONIVEL',
};
const rucula: ProdutoLoja = { ...banana, id: 'r', nome: 'Rúcula', unidade: 'UN', fracionavel: false, situacao: 'ESGOTADO' };
const base: DadosPedido = { nome: 'Ana', telefone: '(11) 98888-7777', entrega: 'RETIRADA', endereco: '', pagamento: 'PIX', observacao: '' };
const ID = '0d3c1a2b-aaaa-bbbb-cccc-1234567890ab';

describe('validarDados', () => {
  it('pede nome, telefone com DDD e endereço na entrega', () => {
    expect(validarDados(base)).toEqual({});
    expect(validarDados({ ...base, nome: ' ' }).nome).toBeTruthy();
    expect(validarDados({ ...base, telefone: '98888' }).telefone).toBeTruthy();
    expect(validarDados({ ...base, entrega: 'ENTREGA', endereco: '' }).endereco).toBeTruthy();
  });
});

describe('montarNovoPedido', () => {
  it('manda só produto e quantidade (o preço é do servidor)', () => {
    const n = montarNovoPedido({ ...base, observacao: ' verdes ' }, [{ produtoId: 'b', quantidadeMilesimos: 1500 }], ID);
    expect(n).toEqual({
      idempotencia: ID,
      cliente: { nome: 'Ana', telefone: '(11) 98888-7777' },
      entrega: { tipo: 'RETIRADA' },
      pagamento: 'PIX',
      observacao: 'verdes',
      itens: [{ produtoId: 'b', quantidadeMilesimos: 1500 }],
    });
  });
  it('carrinho vazio não vira pedido', () => {
    expect(() => montarNovoPedido(base, [], ID)).toThrow();
  });
});

describe('demonstração (imita a API)', () => {
  it('preço do catálogo, taxa provisória e reserva de 30 min', () => {
    const n = montarNovoPedido({ ...base, entrega: 'ENTREGA', endereco: 'Rua A, 10' }, [{ produtoId: 'b', quantidadeMilesimos: 1500 }], ID);
    const p = criarPedidoDemo(n, [banana], 1001, '2026-11-11T12:00:00.000Z');
    expect(p.subtotalCentavos).toBe(1049);
    expect(p.entrega).toEqual({ tipo: 'ENTREGA', endereco: 'Rua A, 10', taxaCentavos: taxaPrevista('ENTREGA') });
    expect(p.totalCentavos).toBe(1049 + taxaPrevista('ENTREGA'));
    expect(p.reservaAte).toBe('2026-11-11T12:30:00.000Z');
    expect(p.temItemPorPeso).toBe(true);
  });
  it('esgotado não entra', () => {
    const n = montarNovoPedido(base, [{ produtoId: 'r', quantidadeMilesimos: 1000 }], ID);
    expect(() => criarPedidoDemo(n, [rucula], 1, '2026-11-11T12:00:00.000Z')).toThrow(/esgotou/);
  });
  it('andamento: retirada termina em "pronto para retirar" e entregue', () => {
    let p = criarPedidoDemo(montarNovoPedido(base, [{ produtoId: 'b', quantidadeMilesimos: 1000 }], ID), [banana], 1, '2026-11-11T12:00:00.000Z');
    const vistos = [];
    for (let k = 0; k < 5; k++) {
      p = avancarDemo(p);
      vistos.push(p.status);
    }
    expect(vistos).toEqual(['PAGO', 'SEPARANDO', 'PRONTO_RETIRADA', 'ENTREGUE', 'ENTREGUE']);
    expect(etapasDoPedido(p).every((e) => e.feito)).toBe(true);
  });
  it('cancelado não marca etapas', () => {
    expect(etapasDoPedido({ status: 'CANCELADO', entrega: { tipo: 'RETIRADA', endereco: null, taxaCentavos: 0 } }).some((e) => e.feito)).toBe(false);
  });
});

describe('tempoParaPagar (contagem do Pix)', () => {
  it('mostra minutos e segundos restantes; zero quando acabou', () => {
    expect(tempoParaPagar('2026-11-10T10:30:00Z', Date.parse('2026-11-10T10:05:30Z'))).toEqual({ texto: '24:30', acabou: false });
    expect(tempoParaPagar('2026-11-10T10:30:00Z', Date.parse('2026-11-10T10:31:00Z'))).toEqual({ texto: '00:00', acabou: true });
  });
});

describe('mascaraTelefone (WhatsApp enquanto digita)', () => {
  it('formata celular e fixo com DDD e ignora o que não é número', () => {
    expect(mascaraTelefone('11988887777')).toBe('(11) 98888-7777');
    expect(mascaraTelefone('1133334444')).toBe('(11) 3333-4444');
    expect(mascaraTelefone('11 9')).toBe('(11) 9');
    expect(mascaraTelefone('1')).toBe('(1');
    expect(mascaraTelefone('')).toBe('');
    expect(mascaraTelefone('119888877776666')).toBe('(11) 98888-7777');
  });
});
