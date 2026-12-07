import { ErroValorInvalido, totalLinha, type Centavos, type Milesimos } from './dinheiro.ts';
import { validarQuantidade, type Unidade } from './unidades.ts';

/**
 * Venda do balcão (bloco 3). Regras puras usadas pela API (sincronização) e pela tela do caixa,
 * para que os dois calculem EXATAMENTE o mesmo total.
 *
 * Arredondamento do item: `totalLinha` (preço × milésimos, metade para cima ao centavo).
 * PROVISÓRIO: Q-002 / RN-VEN-05 — a cliente ainda não confirmou o arredondamento.
 * O total da venda é a soma dos itens já arredondados (não se arredonda de novo no fim).
 */

// PROVISÓRIO: Q-018 — formas aceitas no balcão ainda não confirmadas (doc 16 §16.5).
export const FORMAS_PAGAMENTO = ['DINHEIRO', 'PIX', 'CARTAO_DEBITO', 'CARTAO_CREDITO', 'FIADO'] as const;
export type FormaPagamento = (typeof FORMAS_PAGAMENTO)[number];

/**
 * Maquininha/conta que recebeu (doc 15, pergunta 6: 4 contas PJ). Só registro, sem integração (RN-PAG-04/05).
 * PROVISÓRIO: Q-018 — confirmar quais maquininhas/contas ficam no balcão. Adicionar aqui é seguro (banco guarda texto).
 */
export const CONTAS_RECEBIMENTO = {
  ITAU_REDE: 'Itaú (maquininha Rede)',
  BRADESCO_CIELO: 'Bradesco (maquininha Cielo)',
  INFINITEPAY: 'InfinitePay',
  C6: 'C6 Bank',
  OUTRA: 'Outra',
} as const;
export type ContaRecebimento = keyof typeof CONTAS_RECEBIMENTO;

/** PROVISÓRIO: Q-018 — cartão exige dizer em qual maquininha passou (para conferência); Pix é opcional. */
const FORMAS_QUE_EXIGEM_CONTA: readonly FormaPagamento[] = ['CARTAO_DEBITO', 'CARTAO_CREDITO'];
const FORMAS_SEM_CONTA: readonly FormaPagamento[] = ['DINHEIRO', 'FIADO'];

/**
 * Fiado no balcão: aceito, sempre com cliente identificado (RN-FIA-01; doc 10 `venda.cliente_id`).
 * PROVISÓRIO: Q-012 (doc 16 §16.4) — "varejo do balcão também pode comprar fiado, ou só atacado?".
 * Desligar aqui recusa toda venda com FIADO.
 */
export const FIADO_NO_BALCAO_PERMITIDO = true;

export function ehFormaPagamento(v: string): v is FormaPagamento {
  return (FORMAS_PAGAMENTO as readonly string[]).includes(v);
}

export function ehContaRecebimento(v: string): v is ContaRecebimento {
  return Object.hasOwn(CONTAS_RECEBIMENTO, v);
}

export interface ItemParaCalculo {
  unidade: Unidade;
  quantidadeMilesimos: Milesimos;
  precoUnitarioCentavos: Centavos;
}

export interface PagamentoVenda {
  forma: FormaPagamento;
  /** Valor abatido da venda (sem o troco). */
  valorCentavos: Centavos;
  /** Só DINHEIRO: quanto o cliente entregou (troco = recebido − valor). */
  recebidoCentavos?: Centavos | null;
  contaRecebimento?: ContaRecebimento | null;
}

function exigirCentavos(v: number, nome: string, minimo = 0): void {
  if (!Number.isSafeInteger(v) || v < minimo) {
    throw new ErroValorInvalido(`${nome} deve ser inteiro em centavos${minimo > 0 ? ' e maior que zero' : ' e não negativo'}`);
  }
}

export function totalItem(item: ItemParaCalculo): Centavos {
  validarQuantidade(item.unidade, item.quantidadeMilesimos);
  exigirCentavos(item.precoUnitarioCentavos, 'preço unitário');
  return totalLinha(item.precoUnitarioCentavos, item.quantidadeMilesimos);
}

/** Soma dos pagamentos = total (exato). Troco só em dinheiro, informado por `recebidoCentavos`. */
export function validarPagamentos(
  totalCentavos: Centavos,
  pagamentos: readonly PagamentoVenda[],
): { trocoCentavos: Centavos; fiadoCentavos: Centavos } {
  exigirCentavos(totalCentavos, 'total');
  let soma = 0;
  let troco = 0;
  let fiado = 0;
  for (const p of pagamentos) {
    if (!ehFormaPagamento(String(p.forma))) {
      throw new ErroValorInvalido(`forma de pagamento inválida: ${String(p.forma)}`);
    }
    exigirCentavos(p.valorCentavos, `valor do pagamento (${p.forma})`, 1);
    soma += p.valorCentavos;
    if (p.forma === 'FIADO') fiado += p.valorCentavos;

    if (p.recebidoCentavos !== undefined && p.recebidoCentavos !== null) {
      if (p.forma !== 'DINHEIRO') throw new ErroValorInvalido('troco só existe em pagamento em dinheiro');
      exigirCentavos(p.recebidoCentavos, 'valor recebido em dinheiro');
      if (p.recebidoCentavos < p.valorCentavos) {
        throw new ErroValorInvalido('valor recebido em dinheiro é menor que o valor pago');
      }
      troco += p.recebidoCentavos - p.valorCentavos;
    }

    const conta = p.contaRecebimento ?? null;
    if (conta !== null && !ehContaRecebimento(String(conta))) {
      throw new ErroValorInvalido(`maquininha/conta desconhecida: ${String(conta)}`);
    }
    if (conta === null && FORMAS_QUE_EXIGEM_CONTA.includes(p.forma)) {
      throw new ErroValorInvalido('informe em qual maquininha/conta o cartão foi passado');
    }
    if (conta !== null && FORMAS_SEM_CONTA.includes(p.forma)) {
      throw new ErroValorInvalido(`pagamento em ${p.forma} não tem maquininha/conta`);
    }
  }
  if (soma !== totalCentavos) {
    throw new ErroValorInvalido(`a soma dos pagamentos (${soma}) é diferente do total da venda (${totalCentavos})`);
  }
  return { trocoCentavos: troco, fiadoCentavos: fiado };
}

export interface VendaParaCalculo {
  itens: readonly ItemParaCalculo[];
  /** Desconto no total da venda (V7). PROVISÓRIO: Q-020 — só quem tem `venda.desconto` (hoje ADMIN). */
  descontoCentavos?: Centavos;
  pagamentos: readonly PagamentoVenda[];
  clienteId: string | null;
  podeDarDesconto: boolean;
}

export interface ResultadoVenda {
  subtotaisItens: Centavos[];
  subtotalCentavos: Centavos;
  descontoCentavos: Centavos;
  totalCentavos: Centavos;
  trocoCentavos: Centavos;
  fiadoCentavos: Centavos;
}

export function calcularVenda(v: VendaParaCalculo): ResultadoVenda {
  if (v.itens.length === 0) throw new ErroValorInvalido('a venda precisa ter pelo menos um item');
  const subtotaisItens = v.itens.map(totalItem);
  const subtotal = subtotaisItens.reduce((a, b) => a + b, 0);
  const desconto = v.descontoCentavos ?? 0;
  exigirCentavos(desconto, 'desconto');
  if (desconto > 0 && !v.podeDarDesconto) throw new ErroValorInvalido('seu perfil não pode dar desconto');
  if (desconto > subtotal) throw new ErroValorInvalido('o desconto não pode ser maior que o subtotal');
  const total = subtotal - desconto;
  const { trocoCentavos, fiadoCentavos } = validarPagamentos(total, v.pagamentos);
  if (fiadoCentavos > 0) {
    if (!FIADO_NO_BALCAO_PERMITIDO) throw new ErroValorInvalido('fiado não é aceito no balcão');
    if (!v.clienteId) throw new ErroValorInvalido('venda fiada precisa de cliente identificado');
  }
  return {
    subtotaisItens,
    subtotalCentavos: subtotal,
    descontoCentavos: desconto,
    totalCentavos: total,
    trocoCentavos,
    fiadoCentavos,
  };
}
