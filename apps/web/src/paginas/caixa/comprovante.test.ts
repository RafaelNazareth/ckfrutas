import { describe, expect, it } from 'vitest';
import { montarComprovante } from './comprovante.ts';
import type { ItemCarrinho } from './carrinho.ts';
import type { ProdutoCaixa, VendaFila } from './tipos.ts';

function produto(p: Partial<ProdutoCaixa>): ProdutoCaixa {
  return {
    id: 'p',
    codigoCurto: 1,
    eanLivrinho: '',
    nome: 'X',
    categoriaNome: null,
    unidade: 'UN',
    fracionavel: false,
    precoCentavos: 100,
    codigosBarras: [],
    esgotado: false,
    saldoMilesimos: 0,
    ...p,
  };
}

const banana = produto({ id: 'b', nome: 'Banana prata', unidade: 'KG', fracionavel: true, precoCentavos: 699 });
const abacaxi = produto({ id: 'a', nome: 'Abacaxi pérola', precoCentavos: 899 });

const itens: ItemCarrinho[] = [
  { chave: '1', produto: banana, quantidadeMilesimos: 1500, precoUnitarioCentavos: 699 },
  { chave: '2', produto: abacaxi, quantidadeMilesimos: 2000, precoUnitarioCentavos: 899 },
];

function venda(v: Partial<VendaFila['payload']>, resumo: Partial<VendaFila['resumo']> = {}): VendaFila {
  return {
    id: 'v1',
    sequencia: 7,
    criadaEm: '2026-11-10T14:05:00.000Z',
    status: 'PENDENTE',
    tentativas: 0,
    payload: { id: 'v1', sequencia: 7, criadaEm: '2026-11-10T14:05:00.000Z', usuarioId: 'u', totalCentavos: 2847, itens: [], pagamentos: [], ...v },
    resumo: { quantidadeItens: 2, trocoCentavos: 0, formas: [], descricao: '', ...resumo },
  };
}

describe('montarComprovante', () => {
  it('lista itens com quantidade × preço e o total', () => {
    const c = montarComprovante(venda({ pagamentos: [{ forma: 'PIX', valorCentavos: 2847 }] }), itens, 'Maria');
    expect(c.numero).toBe(7);
    expect(c.operador).toBe('Maria');
    expect(c.linhas).toEqual([
      { nome: 'Banana prata', conta: '1,500 kg × R$ 6,99/kg', valorCentavos: 1049 },
      { nome: 'Abacaxi pérola', conta: '2 un × R$ 8,99/un', valorCentavos: 1798 },
    ]);
    expect(c.totalCentavos).toBe(2847);
    expect(c.pagamentos).toEqual([{ rotulo: 'Pix', valorCentavos: 2847 }]);
    expect(c.fiado).toBe(false);
  });

  it('dinheiro mostra o valor recebido e o troco', () => {
    const c = montarComprovante(
      venda({ pagamentos: [{ forma: 'DINHEIRO', valorCentavos: 2847, recebidoCentavos: 5000 }] }, { trocoCentavos: 2153 }),
      itens,
      'Maria',
    );
    expect(c.pagamentos).toEqual([{ rotulo: 'Dinheiro', valorCentavos: 2847, recebidoCentavos: 5000 }]);
    expect(c.trocoCentavos).toBe(2153);
  });

  it('fiado leva o nome do cliente e pede assinatura', () => {
    const c = montarComprovante(
      venda({ clienteId: 'c', pagamentos: [{ forma: 'FIADO', valorCentavos: 2847 }] }, { clienteNome: 'Padaria Pão Quente' }),
      itens,
      'Maria',
    );
    expect(c.cliente).toBe('Padaria Pão Quente');
    expect(c.fiado).toBe(true);
  });

  it('desconto aparece com o subtotal antes dele', () => {
    const c = montarComprovante(venda({ descontoCentavos: 347, totalCentavos: 2500, pagamentos: [{ forma: 'PIX', valorCentavos: 2500 }] }), itens, 'Maria');
    expect(c.subtotalCentavos).toBe(2847);
    expect(c.descontoCentavos).toBe(347);
    expect(c.totalCentavos).toBe(2500);
  });

  it('sem desconto, desconto zero', () => {
    expect(montarComprovante(venda({ pagamentos: [{ forma: 'PIX', valorCentavos: 2847 }] }), itens, 'Maria').descontoCentavos).toBe(0);
  });
});

describe('comprovante de exemplo (teste da impressora)', () => {
  it('diz que não é venda e fecha a conta (total + troco = recebido)', async () => {
    const { comprovanteDeExemplo } = await import('./comprovante.ts');
    const c = comprovanteDeExemplo('Ana', new Date('2026-11-19T15:00:00Z'));
    expect(c.cliente).toContain('não é venda');
    expect(c.linhas.reduce((s, l) => s + l.valorCentavos, 0)).toBe(c.totalCentavos);
    expect(c.totalCentavos + c.trocoCentavos).toBe(c.pagamentos[0]!.recebidoCentavos);
  });
});
