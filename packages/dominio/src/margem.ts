import type { Centavos, Milesimos } from './dinheiro.ts';
import { centavosParaCsv, gerarCsv, milesimosParaCsv, type CelulaCsv, type ProdutoRelatorio } from './relatorios.ts';
import { ehUnidade, UNIDADES } from './unidades.ts';

/**
 * Custo e margem por produto (IF-24). Contas puras: a API busca as vendas por produto e as entradas com custo.
 *
 * PROVISÓRIO (Q-032 — custo da mercadoria ainda não confirmado pela cliente):
 *  - custo de cada produto = custo MÉDIO PONDERADO de todas as entradas (compras) com custo informado, do início
 *    até o último dia do período do relatório (ponderado pela quantidade comprada);
 *  - custo zero é custo informado (mercadoria ganha); entrada sem custo não entra na média;
 *  - produto sem nenhuma entrada com custo fica "sem custo" e NÃO entra no total da margem;
 *  - receita por produto = soma dos itens (antes do desconto dado no total da venda do balcão);
 *  - o atacado é lançado só pelo valor (sem produto) e por isso não tem custo por produto (ver doc 22).
 */

export interface EntradaCusto {
  quantidadeMilesimos: Milesimos;
  /** Custo por kg/unidade (centavos). */
  custoUnitarioCentavos: Centavos;
}

/** Σ(custo × quantidade) ÷ Σ quantidade, arredondado ao centavo (metade para cima). Sem entradas → null. */
export function custoMedioPonderado(entradas: readonly EntradaCusto[]): Centavos | null {
  let quantidade = 0;
  let valorVezesMilesimos = 0;
  for (const e of entradas) {
    if (e.quantidadeMilesimos <= 0) continue;
    quantidade += e.quantidadeMilesimos;
    valorVezesMilesimos += e.custoUnitarioCentavos * e.quantidadeMilesimos;
  }
  return custoMedioDeSomas(valorVezesMilesimos, quantidade);
}

/** Mesma conta de `custoMedioPonderado`, a partir das somas já feitas no banco. */
export function custoMedioDeSomas(somaCustoVezesMilesimos: number, somaMilesimos: number): Centavos | null {
  if (somaMilesimos <= 0) return null;
  return Math.floor((2 * somaCustoVezesMilesimos + somaMilesimos) / (2 * somaMilesimos));
}

/** Custo de uma quantidade: custo por kg/un × milésimos ÷ 1000, arredondado ao centavo. */
export function custoEstimado(custoUnitario: Centavos, quantidade: Milesimos): Centavos {
  return Math.floor((custoUnitario * quantidade + 500) / 1000);
}

export interface LinhaMargem {
  produtoId: string;
  codigo: number | null;
  nome: string;
  unidade: string;
  quantidadeMilesimos: Milesimos;
  receitaCentavos: Centavos;
  semCusto: boolean;
  custoMedioUnitarioCentavos: Centavos | null;
  custoEstimadoCentavos: Centavos | null;
  lucroBrutoCentavos: Centavos | null;
  /** Lucro ÷ receita (fração; pode ser negativa). null sem custo ou sem receita. */
  margem: number | null;
}

export interface TotaisMargem {
  /** Receita de todos os produtos (com e sem custo). */
  receitaCentavos: Centavos;
  receitaComCustoCentavos: Centavos;
  receitaSemCustoCentavos: Centavos;
  custoEstimadoCentavos: Centavos;
  lucroBrutoCentavos: Centavos;
  /** Só dos produtos com custo. null quando nenhum tem custo. */
  margem: number | null;
  produtosSemCusto: number;
}

export interface RelatorioMargem {
  produtos: LinhaMargem[];
  totais: TotaisMargem;
}

const comparadorNome = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

/** Junta vendas por produto e custo médio de cada produto. Ordem: maior lucro bruto; "sem custo" no fim. */
export function montarMargem(vendidos: readonly ProdutoRelatorio[], custos: ReadonlyMap<string, Centavos>): RelatorioMargem {
  const produtos: LinhaMargem[] = vendidos.map((p) => {
    const custo = custos.get(p.produtoId);
    if (custo === undefined) {
      return {
        produtoId: p.produtoId,
        codigo: p.codigo,
        nome: p.nome,
        unidade: p.unidade,
        quantidadeMilesimos: p.quantidadeMilesimos,
        receitaCentavos: p.valorCentavos,
        semCusto: true,
        custoMedioUnitarioCentavos: null,
        custoEstimadoCentavos: null,
        lucroBrutoCentavos: null,
        margem: null,
      };
    }
    const custoTotal = custoEstimado(custo, p.quantidadeMilesimos);
    const lucro = p.valorCentavos - custoTotal;
    return {
      produtoId: p.produtoId,
      codigo: p.codigo,
      nome: p.nome,
      unidade: p.unidade,
      quantidadeMilesimos: p.quantidadeMilesimos,
      receitaCentavos: p.valorCentavos,
      semCusto: false,
      custoMedioUnitarioCentavos: custo,
      custoEstimadoCentavos: custoTotal,
      lucroBrutoCentavos: lucro,
      margem: p.valorCentavos > 0 ? lucro / p.valorCentavos : null,
    };
  });
  produtos.sort(
    (a, b) =>
      Number(a.semCusto) - Number(b.semCusto) ||
      (b.lucroBrutoCentavos ?? b.receitaCentavos) - (a.lucroBrutoCentavos ?? a.receitaCentavos) ||
      comparadorNome.compare(a.nome, b.nome),
  );

  const totais: TotaisMargem = {
    receitaCentavos: 0,
    receitaComCustoCentavos: 0,
    receitaSemCustoCentavos: 0,
    custoEstimadoCentavos: 0,
    lucroBrutoCentavos: 0,
    margem: null,
    produtosSemCusto: 0,
  };
  for (const p of produtos) {
    totais.receitaCentavos += p.receitaCentavos;
    if (p.semCusto) {
      totais.receitaSemCustoCentavos += p.receitaCentavos;
      totais.produtosSemCusto += 1;
    } else {
      totais.receitaComCustoCentavos += p.receitaCentavos;
      totais.custoEstimadoCentavos += p.custoEstimadoCentavos ?? 0;
      totais.lucroBrutoCentavos += p.lucroBrutoCentavos ?? 0;
    }
  }
  if (totais.receitaComCustoCentavos > 0) totais.margem = totais.lucroBrutoCentavos / totais.receitaComCustoCentavos;
  return { produtos, totais };
}

/** 0.43679 → "43,7" (uma casa, vírgula decimal). */
export function percentualParaCsv(fracao: number): string {
  return (Math.round(fracao * 1000) / 10).toFixed(1).replace('.', ',');
}

function abreviacaoUnidade(unidade: string): string {
  return ehUnidade(unidade) ? UNIDADES[unidade].abreviacao : unidade.toLowerCase();
}

/** CSV da margem por produto (Excel em português). Produtos sem custo saem como "sem custo". */
export function csvMargem(r: RelatorioMargem): string {
  const n = (s: string) => ({ numero: s });
  const linhas: CelulaCsv[][] = [
    ['Código', 'Produto', 'Unidade', 'Qtd. vendida', 'Receita (R$)', 'Custo médio (R$)', 'Custo estimado (R$)', 'Lucro bruto (R$)', 'Margem (%)'],
  ];
  for (const p of r.produtos) {
    const base: CelulaCsv[] = [
      p.codigo === null ? '' : String(p.codigo),
      p.nome,
      abreviacaoUnidade(p.unidade),
      n(milesimosParaCsv(p.quantidadeMilesimos, p.unidade)),
      n(centavosParaCsv(p.receitaCentavos)),
    ];
    if (p.semCusto) linhas.push([...base, 'sem custo', '', '', '']);
    else
      linhas.push([
        ...base,
        n(centavosParaCsv(p.custoMedioUnitarioCentavos ?? 0)),
        n(centavosParaCsv(p.custoEstimadoCentavos ?? 0)),
        n(centavosParaCsv(p.lucroBrutoCentavos ?? 0)),
        p.margem === null ? '' : n(percentualParaCsv(p.margem)),
      ]);
  }
  const t = r.totais;
  linhas.push([
    '',
    'Total (só com custo)',
    '',
    '',
    n(centavosParaCsv(t.receitaComCustoCentavos)),
    '',
    n(centavosParaCsv(t.custoEstimadoCentavos)),
    n(centavosParaCsv(t.lucroBrutoCentavos)),
    t.margem === null ? '' : n(percentualParaCsv(t.margem)),
  ]);
  return gerarCsv(linhas);
}
