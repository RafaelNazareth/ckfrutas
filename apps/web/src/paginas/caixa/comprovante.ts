/**
 * Comprovante da venda para a impressora do balcão (F8). Não é cupom fiscal: só a conferência do cliente.
 * Montado na hora da venda a partir dos itens da tela (o registro da fila só guarda o id do produto).
 */
import { NOME_EMPRESA } from '../../marca.ts';
import { ROTULO_FORMA, subtotalItem, type ItemCarrinho } from './carrinho.ts';
import { quantidadeComUnidade } from './fechamento.ts';
import { precoPorUnidade } from './teclasRapidas.ts';
import type { VendaFila } from './tipos.ts';

export interface LinhaComprovante {
  nome: string;
  conta: string;
  valorCentavos: number;
}

export interface PagamentoComprovante {
  rotulo: string;
  valorCentavos: number;
  /** Só em dinheiro: quanto o cliente entregou. */
  recebidoCentavos?: number;
}

export interface Comprovante {
  empresa: string;
  numero: number;
  /** ISO da venda. */
  quando: string;
  operador: string;
  cliente: string | null;
  linhas: LinhaComprovante[];
  /** Soma dos itens, antes do desconto. */
  subtotalCentavos: number;
  descontoCentavos: number;
  totalCentavos: number;
  pagamentos: PagamentoComprovante[];
  trocoCentavos: number;
  /** Venda no fiado: o comprovante leva linha de assinatura. */
  fiado: boolean;
}

export function montarComprovante(venda: VendaFila, itens: readonly ItemCarrinho[], operador: string): Comprovante {
  return {
    empresa: NOME_EMPRESA,
    numero: venda.sequencia,
    quando: venda.criadaEm,
    operador,
    cliente: venda.resumo.clienteNome ?? null,
    linhas: itens.map((i) => ({
      nome: i.produto.nome,
      conta: `${quantidadeComUnidade(i.quantidadeMilesimos, i.produto.unidade)} × ${precoPorUnidade({ ...i.produto, precoCentavos: i.precoUnitarioCentavos })}`,
      valorCentavos: subtotalItem(i),
    })),
    subtotalCentavos: venda.payload.totalCentavos + (venda.payload.descontoCentavos ?? 0),
    descontoCentavos: venda.payload.descontoCentavos ?? 0,
    totalCentavos: venda.payload.totalCentavos,
    pagamentos: venda.payload.pagamentos.map((p) => ({
      rotulo: ROTULO_FORMA[p.forma],
      valorCentavos: p.valorCentavos,
      ...(p.recebidoCentavos != null ? { recebidoCentavos: p.recebidoCentavos } : {}),
    })),
    trocoCentavos: venda.resumo.trocoCentavos,
    fiado: venda.payload.pagamentos.some((p) => p.forma === 'FIADO'),
  };
}

/** Comprovante de mentira para o "Imprimir teste" pelo Windows (janela Impressora, doc 26). Não é venda. */
export function comprovanteDeExemplo(operador: string, agora: Date = new Date()): Comprovante {
  return {
    empresa: NOME_EMPRESA,
    numero: 0,
    quando: agora.toISOString(),
    operador,
    cliente: 'TESTE DE IMPRESSÃO (não é venda)',
    linhas: [
      { nome: 'Banana prata', conta: '1,235 kg × R$ 6,99/kg', valorCentavos: 863 },
      { nome: 'Maçã gala', conta: '2 un × R$ 6,99', valorCentavos: 1398 },
    ],
    subtotalCentavos: 2261,
    descontoCentavos: 0,
    totalCentavos: 2261,
    pagamentos: [{ rotulo: 'Dinheiro', valorCentavos: 2261, recebidoCentavos: 5000 }],
    trocoCentavos: 2739,
    fiado: false,
  };
}
