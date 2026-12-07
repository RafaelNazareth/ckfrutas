/**
 * Venda em andamento no caixa: itens, pagamentos e montagem do registro da fila.
 * Os cálculos usam as MESMAS funções do servidor (@frutas/dominio: totalItem, calcularVenda, validarPagamentos);
 * se o total da tela não bater com o do servidor a venda é rejeitada.
 */
import {
  calcularVenda,
  CONTAS_RECEBIMENTO,
  ErroValorInvalido,
  totalItem,
  type ContaRecebimento,
  type FormaPagamento,
} from '@frutas/dominio';
import type { ClienteCaixa, PagamentoEnvio, ProdutoCaixa, VendaEnvio, VendaFila } from './tipos.ts';

export interface ItemCarrinho {
  /** Chave da linha na tela (o mesmo produto pode aparecer em linhas diferentes, ex.: dois pesos). */
  chave: string;
  produto: ProdutoCaixa;
  quantidadeMilesimos: number;
  precoUnitarioCentavos: number;
  codigoLido?: string;
  origemPeso?: 'BALANCA' | 'DIGITADO';
}

export function subtotalItem(i: ItemCarrinho): number {
  return totalItem({
    unidade: i.produto.unidade,
    quantidadeMilesimos: i.quantidadeMilesimos,
    precoUnitarioCentavos: i.precoUnitarioCentavos,
  });
}

export function totalCarrinho(itens: readonly ItemCarrinho[]): number {
  return itens.reduce((s, i) => s + subtotalItem(i), 0);
}

/**
 * Acrescenta um item. Produto por unidade já presente (mesmo preço) soma na mesma linha;
 * produto por peso sempre vira linha nova (cada pesagem é uma linha).
 * Lança ErroValorInvalido se a quantidade não serve para a unidade.
 */
export function adicionarItem(itens: readonly ItemCarrinho[], novo: Omit<ItemCarrinho, 'chave'>, chave: string): ItemCarrinho[] {
  subtotalItem({ ...novo, chave }); // valida quantidade × unidade antes de mexer na lista
  if (!novo.produto.fracionavel) {
    const n = itens.findIndex((i) => i.produto.id === novo.produto.id && i.precoUnitarioCentavos === novo.precoUnitarioCentavos);
    if (n >= 0) {
      const lista = [...itens];
      const atual = lista[n]!;
      lista[n] = { ...atual, quantidadeMilesimos: atual.quantidadeMilesimos + novo.quantidadeMilesimos };
      return lista;
    }
  }
  return [...itens, { ...novo, chave }];
}

export function removerItem(itens: readonly ItemCarrinho[], chave: string): ItemCarrinho[] {
  return itens.filter((i) => i.chave !== chave);
}

/**
 * Remove uma linha (X da linha ou Del) e diz qual fica escolhida depois: a que ocupou o lugar
 * da removida, ou a anterior se era a última. Sem `alvo`, remove o escolhido; sem escolhido, a última linha.
 * Devolve null quando não há o que remover.
 */
export function removerLinha(
  itens: readonly ItemCarrinho[],
  alvo: string | null,
  selecionado: string | null,
): { itens: ItemCarrinho[]; selecionado: string | null; removido: ItemCarrinho } | null {
  const chave = alvo ?? (itens.some((i) => i.chave === selecionado) ? selecionado : itens.at(-1)?.chave);
  const n = itens.findIndex((i) => i.chave === chave);
  if (n < 0) return null;
  const lista = removerItem(itens, itens[n]!.chave);
  // Removeu outra linha (clique no X): o escolhido continua, se ainda existir.
  const continua = selecionado !== itens[n]!.chave && lista.some((i) => i.chave === selecionado);
  return {
    itens: lista,
    selecionado: continua ? selecionado : (lista[Math.min(n, lista.length - 1)]?.chave ?? null),
    removido: itens[n]!,
  };
}

export interface ResumoCupom {
  linhas: number;
  /** Soma das quantidades vendidas por unidade (un, cx, dz…), em unidades inteiras. */
  unidades: number;
  /** Soma do que foi vendido por peso, em milésimos de kg. */
  pesoMilesimos: number;
  subtotalCentavos: number;
}

/** Rodapé do cupom na tela: "3 itens · 3 un · 2,120 kg". */
export function resumoDoCupom(itens: readonly ItemCarrinho[]): ResumoCupom {
  let unidades = 0;
  let pesoMilesimos = 0;
  for (const i of itens) {
    if (i.produto.fracionavel) pesoMilesimos += i.quantidadeMilesimos;
    else unidades += i.quantidadeMilesimos / 1000;
  }
  return { linhas: itens.length, unidades, pesoMilesimos, subtotalCentavos: totalCarrinho(itens) };
}

/**
 * F5: troca a quantidade (ou o peso) de uma linha. Valida contra a unidade do produto
 * (produto por unidade não aceita fração). Lança ErroValorInvalido.
 */
export function alterarQuantidade(itens: readonly ItemCarrinho[], chave: string, quantidadeMilesimos: number): ItemCarrinho[] {
  const n = itens.findIndex((i) => i.chave === chave);
  if (n < 0) throw new ErroValorInvalido('escolha o item que vai mudar');
  if (!Number.isInteger(quantidadeMilesimos) || quantidadeMilesimos <= 0) throw new ErroValorInvalido('a quantidade precisa ser maior que zero');
  const novo = { ...itens[n]!, quantidadeMilesimos };
  subtotalItem(novo); // mesma validação de unidade da inclusão
  const lista = [...itens];
  lista[n] = novo;
  return lista;
}

/**
 * F6: desconto digitado em reais ("5", "2,50", "R$ 1,99") ou em porcentagem ("10%").
 * Porcentagem arredonda para baixo no centavo (nunca desconta a mais). Vazio ou zero = sem desconto.
 * PROVISÓRIO: Q-020 (quem pode dar desconto e até quanto). Hoje só ADMIN (permissão venda.desconto).
 */
export function descontoDigitado(texto: string, subtotalCentavos: number): number {
  const t = texto.replace(/R\$/i, '').replace(/\s+/g, '');
  if (!t) return 0;
  const porcento = t.endsWith('%');
  const numero = porcento ? t.slice(0, -1) : t;
  if (!/^\d{1,7}(,\d{1,2})?$/.test(numero)) throw new ErroValorInvalido('desconto inválido. Digite em reais (ex.: 2,50) ou em % (ex.: 10%)');
  const [inteiro, fracao = ''] = numero.split(',');
  const centesimos = Number(inteiro) * 100 + Number(fracao.padEnd(2, '0'));
  let desconto: number;
  if (porcento) {
    if (centesimos > 10000) throw new ErroValorInvalido('o desconto não pode passar de 100%');
    desconto = Math.floor((subtotalCentavos * centesimos) / 10000);
  } else {
    desconto = centesimos;
  }
  if (desconto > subtotalCentavos) throw new ErroValorInvalido('o desconto não pode ser maior que o subtotal');
  return desconto;
}

// ---------- Pagamentos ----------

export const ROTULO_FORMA: Record<FormaPagamento, string> = {
  DINHEIRO: 'Dinheiro',
  PIX: 'Pix',
  CARTAO_DEBITO: 'Débito',
  CARTAO_CREDITO: 'Crédito',
  FIADO: 'Fiado',
};

export function rotuloConta(conta: string | null | undefined): string {
  if (!conta) return 'Sem maquininha/conta';
  return Object.hasOwn(CONTAS_RECEBIMENTO, conta) ? CONTAS_RECEBIMENTO[conta as ContaRecebimento] : conta;
}

export function ehCartao(f: FormaPagamento): boolean {
  return f === 'CARTAO_DEBITO' || f === 'CARTAO_CREDITO';
}

export function somaPagamentos(pagamentos: readonly PagamentoEnvio[]): number {
  return pagamentos.reduce((s, p) => s + p.valorCentavos, 0);
}

export function faltaPagar(totalCentavos: number, pagamentos: readonly PagamentoEnvio[]): number {
  return totalCentavos - somaPagamentos(pagamentos);
}

export function trocoDe(pagamentos: readonly PagamentoEnvio[]): number {
  return pagamentos.reduce((s, p) => s + (p.recebidoCentavos != null ? p.recebidoCentavos - p.valorCentavos : 0), 0);
}

export interface NovoPagamento {
  forma: FormaPagamento;
  /** Em DINHEIRO é o valor que o cliente entregou; nas demais, o valor pago nessa forma. */
  valorDigitadoCentavos: number | null;
  contaRecebimento?: ContaRecebimento | null;
}

/**
 * Monta um pagamento a partir do que foi digitado, considerando quanto ainda falta.
 * - Dinheiro: entregou mais que o que falta → paga o que falta e o resto é troco.
 * - Demais formas: não pode passar do que falta (troco só existe em dinheiro).
 * Erro de digitação → ErroValorInvalido com o texto para a tela.
 */
export function criarPagamento(falta: number, novo: NovoPagamento): PagamentoEnvio {
  if (falta <= 0) throw new ErroValorInvalido('Nada falta pagar');
  const v = novo.valorDigitadoCentavos;
  if (v === null || !Number.isSafeInteger(v) || v <= 0) throw new ErroValorInvalido('Informe o valor');
  const conta = novo.contaRecebimento ?? null;
  if (ehCartao(novo.forma) && !conta) throw new ErroValorInvalido('Escolha a maquininha em que o cartão foi passado');

  if (novo.forma === 'DINHEIRO') {
    return { forma: 'DINHEIRO', valorCentavos: Math.min(v, falta), recebidoCentavos: v };
  }
  if (v > falta) throw new ErroValorInvalido('Valor maior que o que falta pagar (troco só em dinheiro)');
  const p: PagamentoEnvio = { forma: novo.forma, valorCentavos: v };
  if (conta && novo.forma !== 'FIADO') p.contaRecebimento = conta;
  return p;
}

// ---------- Montar a venda para a fila ----------

export interface DadosVenda {
  id: string;
  sequencia: number;
  criadaEm: string;
  usuarioId: string;
  itens: readonly ItemCarrinho[];
  pagamentos: readonly PagamentoEnvio[];
  cliente?: ClienteCaixa | null;
  /** Desconto na venda toda (F6). */
  descontoCentavos?: number;
  /** Perfil com a permissão venda.desconto (a mesma regra do servidor). */
  podeDarDesconto?: boolean;
}

/**
 * Confere tudo com as regras do domínio (as mesmas do servidor) e monta o registro da fila.
 * Lança ErroValorInvalido (ex.: soma dos pagamentos ≠ total, fiado sem cliente).
 */
export function montarVendaFila(d: DadosVenda): VendaFila {
  const cliente = d.cliente ?? null;
  const calc = calcularVenda({
    itens: d.itens.map((i) => ({
      unidade: i.produto.unidade,
      quantidadeMilesimos: i.quantidadeMilesimos,
      precoUnitarioCentavos: i.precoUnitarioCentavos,
    })),
    descontoCentavos: d.descontoCentavos ?? 0, // PROVISÓRIO: Q-020 (só ADMIN, permissão venda.desconto)
    pagamentos: d.pagamentos,
    clienteId: cliente?.id ?? null,
    podeDarDesconto: d.podeDarDesconto ?? false,
  });

  const payload: VendaEnvio = {
    id: d.id,
    sequencia: d.sequencia,
    criadaEm: d.criadaEm,
    usuarioId: d.usuarioId,
    totalCentavos: calc.totalCentavos,
    itens: d.itens.map((i) => {
      const item: VendaEnvio['itens'][number] = {
        produtoId: i.produto.id,
        quantidadeMilesimos: i.quantidadeMilesimos,
        precoUnitarioCentavos: i.precoUnitarioCentavos,
      };
      if (i.codigoLido) item.codigoLido = i.codigoLido.slice(0, 60);
      if (i.origemPeso) item.origemPeso = i.origemPeso;
      return item;
    }),
    pagamentos: d.pagamentos.map((p) => ({ ...p })),
  };
  if (cliente) payload.clienteId = cliente.id;
  if (calc.descontoCentavos > 0) payload.descontoCentavos = calc.descontoCentavos;

  return {
    id: d.id,
    sequencia: d.sequencia,
    criadaEm: d.criadaEm,
    status: 'PENDENTE',
    payload,
    resumo: {
      quantidadeItens: d.itens.length,
      trocoCentavos: calc.trocoCentavos,
      formas: [...new Set(d.pagamentos.map((p) => p.forma))],
      clienteNome: cliente?.nome,
      descricao: d.itens.map((i) => i.produto.nome).join(', ').slice(0, 120),
    },
    tentativas: 0,
  };
}
