import { ErroValorInvalido, type Centavos } from './dinheiro.ts';
import { formatarDataBR, somarDias, type DataLocal } from './datas.ts';
import { centavosParaCsv, gerarCsv, type CelulaCsv, type PeriodoRelatorio } from './relatorios.ts';
import { percentualParaCsv } from './margem.ts';

/**
 * Despesas simples da loja (IF-25) e "Resultado do mês".
 *
 * PROVISÓRIO (Q-032 e pendência nova do resultado — ver relatório da etapa):
 *  - categoria é texto livre com uma lista simples de sugestões (aluguel, funcionários, combustível, embalagens,
 *    fornecedor, outras); o que a cliente digitar fora da lista também vale;
 *  - despesa nunca é apagada: o erro se corrige com ESTORNO (lançamento compensatório de mesmo valor e mesma data);
 *  - resultado = vendas − devoluções/cancelamentos − custo das mercadorias − despesas, onde o custo das
 *    mercadorias é o custo médio estimado do que foi vendido com produto (balcão e site; ver margem.ts). O atacado
 *    é lançado só pelo valor e fica sem custo até a cliente decidir como estimar (doc 22).
 */

export const CATEGORIAS_DESPESA = ['Aluguel', 'Funcionários', 'Combustível', 'Embalagens', 'Fornecedor', 'Outras'] as const;

export const FORMAS_PAGAMENTO_DESPESA = ['DINHEIRO', 'PIX', 'CARTAO_DEBITO', 'CARTAO_CREDITO', 'TRANSFERENCIA', 'BOLETO', 'OUTRA'] as const;
export type FormaPagamentoDespesa = (typeof FORMAS_PAGAMENTO_DESPESA)[number];

export const ROTULO_FORMA_DESPESA: Record<FormaPagamentoDespesa, string> = {
  DINHEIRO: 'Dinheiro',
  PIX: 'Pix',
  CARTAO_DEBITO: 'Cartão de débito',
  CARTAO_CREDITO: 'Cartão de crédito',
  TRANSFERENCIA: 'Transferência',
  BOLETO: 'Boleto',
  OUTRA: 'Outra',
};

export const MAXIMO_CATEGORIA = 60;

const semAcento = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Categoria da lista (sem diferença de maiúscula/acento) ou texto livre limpo, com a 1ª letra maiúscula. */
export function normalizarCategoria(texto: string): string {
  const limpo = texto.trim().replace(/\s+/g, ' ');
  if (!limpo) throw new ErroValorInvalido('informe a categoria');
  if (limpo.length > MAXIMO_CATEGORIA) throw new ErroValorInvalido(`a categoria pode ter no máximo ${MAXIMO_CATEGORIA} letras`);
  const daLista = CATEGORIAS_DESPESA.find((c) => semAcento(c) === semAcento(limpo));
  return daLista ?? limpo.charAt(0).toUpperCase() + limpo.slice(1);
}

/** Data da despesa: válida e não no futuro (a API recusa futuro). */
export function validarDataDespesa(data: DataLocal, hoje: DataLocal): void {
  somarDias(data, 0); // data inexistente → ErroValorInvalido
  if (data > hoje) throw new ErroValorInvalido('a data da despesa não pode ser no futuro');
}

// ---------------------------------------------------------------- resultado

export interface EntradaResultado {
  /** Vendas do período antes de tirar devoluções e cancelamentos. */
  vendasBrutasCentavos: Centavos;
  devolucoesCentavos: Centavos;
  custoMercadoriasCentavos: Centavos;
  despesasCentavos: Centavos;
}

export interface ResultadoPeriodo extends EntradaResultado {
  vendasLiquidasCentavos: Centavos;
  /** Vendas líquidas − custo das mercadorias. */
  lucroBrutoCentavos: Centavos;
  /** Lucro bruto − despesas. */
  resultadoCentavos: Centavos;
  /** Resultado ÷ vendas líquidas; null sem vendas. */
  margemResultado: number | null;
}

export function montarResultado(e: EntradaResultado): ResultadoPeriodo {
  const vendasLiquidasCentavos = e.vendasBrutasCentavos - e.devolucoesCentavos;
  const lucroBrutoCentavos = vendasLiquidasCentavos - e.custoMercadoriasCentavos;
  const resultadoCentavos = lucroBrutoCentavos - e.despesasCentavos;
  return {
    ...e,
    vendasLiquidasCentavos,
    lucroBrutoCentavos,
    resultadoCentavos,
    margemResultado: vendasLiquidasCentavos > 0 ? resultadoCentavos / vendasLiquidasCentavos : null,
  };
}

export interface DespesaPorCategoria {
  categoria: string;
  valorCentavos: Centavos;
}

/** CSV do resultado: a conta linha a linha e, depois, as despesas por categoria. */
export function csvResultado(r: ResultadoPeriodo, p: PeriodoRelatorio, porCategoria: readonly DespesaPorCategoria[]): string {
  const n = (c: number) => ({ numero: centavosParaCsv(c) });
  const titulo = p.de === p.ate ? formatarDataBR(p.de) : `${formatarDataBR(p.de)} a ${formatarDataBR(p.ate)}`;
  const linhas: CelulaCsv[][] = [
    [`Resultado de ${titulo}`, 'Valor (R$)'],
    ['Vendas', n(r.vendasBrutasCentavos)],
    ['(−) Devoluções e cancelamentos', n(-r.devolucoesCentavos)],
    ['Vendas líquidas', n(r.vendasLiquidasCentavos)],
    ['(−) Custo das mercadorias', n(-r.custoMercadoriasCentavos)],
    ['Lucro bruto', n(r.lucroBrutoCentavos)],
    ['(−) Despesas', n(-r.despesasCentavos)],
    ['Resultado', n(r.resultadoCentavos)],
    ['Margem do resultado (%)', r.margemResultado === null ? '' : { numero: percentualParaCsv(r.margemResultado) }],
    [],
    ['Despesas por categoria', 'Valor (R$)'],
    ...porCategoria.map((d): CelulaCsv[] => [d.categoria, n(d.valorCentavos)]),
  ];
  return gerarCsv(linhas);
}
