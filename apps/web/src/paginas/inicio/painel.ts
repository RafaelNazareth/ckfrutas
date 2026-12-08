/**
 * Contas do painel inicial (puras, testadas em painel.test.ts).
 * Dinheiro em centavos; quantidade em milésimos.
 */
import {
  abaixoDoMinimo,
  CANAIS_RELATORIO,
  FORMAS_PAGAMENTO,
  ROTULO_CANAL,
  somarDias,
  type CanalRelatorio,
  type DataLocal,
  type FormaPagamento,
  type PeriodoRelatorio,
  type ResumoVendas,
} from '@frutas/dominio';
import type { SaldoCliente } from '../../api/tipos.ts';
import { ROTULO_FORMA } from '../caixa/carrinho.ts';

export interface ResumoFiado {
  totalCentavos: number;
  quantidadeDevedores: number;
  maiores: SaldoCliente[];
}

/** Quem deve (saldo > 0), do maior para o menor; `limite` corta a lista de maiores. */
export function resumoFiado(saldos: readonly SaldoCliente[] | undefined, limite: number): ResumoFiado {
  const devedores = (saldos ?? []).filter((s) => s.saldoCentavos > 0).sort((a, b) => b.saldoCentavos - a.saldoCentavos);
  return {
    totalCentavos: devedores.reduce((t, s) => t + s.saldoCentavos, 0),
    quantidadeDevedores: devedores.length,
    maiores: devedores.slice(0, limite),
  };
}

interface ProdutoAlerta {
  saldoMilesimos: number;
  esgotadoManual: boolean;
  ativo: boolean;
  /** Estoque mínimo (null/ausente = sem mínimo). */
  estoqueMinimoMilesimos?: number | null;
}

/**
 * Produtos ativos que pedem atenção: saldo negativo, zerado, marcados esgotados ou no estoque mínimo/abaixo
 * (regra do dominio, abaixoDoMinimo). Menor saldo primeiro.
 */
export function produtosEmAlerta<T extends ProdutoAlerta>(produtos: readonly T[] | undefined): T[] {
  return (produtos ?? [])
    .filter((p) => p.ativo && (p.saldoMilesimos <= 0 || p.esgotadoManual || abaixoDoMinimo(p.saldoMilesimos, p.estoqueMinimoMilesimos)))
    .sort((a, b) => a.saldoMilesimos - b.saldoMilesimos);
}

/** Quantos produtos ativos estão no estoque mínimo ou abaixo (para repor). */
export function contarParaRepor(produtos: readonly ProdutoAlerta[] | undefined): number {
  return (produtos ?? []).filter((p) => p.ativo && abaixoDoMinimo(p.saldoMilesimos, p.estoqueMinimoMilesimos)).length;
}

export interface FatiaForma {
  forma: FormaPagamento;
  rotulo: string;
  valorCentavos: number;
  /** 0..1 do total recebido no dia. */
  fracao: number;
}

/**
 * Recebido por forma de pagamento (só as que tiveram valor), da maior para a menor.
 * FIADO fica de fora: venda fiada não é dinheiro recebido hoje.
 */
export function fatiasPorForma(porForma: Record<FormaPagamento, number>): FatiaForma[] {
  const formas = FORMAS_PAGAMENTO.filter((f) => f !== 'FIADO');
  const total = formas.reduce((t, f) => t + (porForma[f] ?? 0), 0);
  if (total <= 0) return [];
  return formas.filter((f) => (porForma[f] ?? 0) > 0)
    .map((f) => ({ forma: f, rotulo: ROTULO_FORMA[f], valorCentavos: porForma[f], fracao: porForma[f] / total }))
    .sort((a, b) => b.valorCentavos - a.valorCentavos);
}

/** Últimos 30 dias contando hoje (o painel compara com os 30 dias anteriores, calculados pela API). */
export function ultimos30Dias(hoje: DataLocal): PeriodoRelatorio {
  return { de: somarDias(hoje, -29), ate: hoje };
}

export interface FatiaCanal {
  canal: CanalRelatorio;
  rotulo: string;
  valorCentavos: number;
  fracao: number;
}

/** Balcão × atacado × site, na ordem fixa dos canais (barra empilhada do painel). */
export function fatiasPorCanal(resumo: ResumoVendas): FatiaCanal[] {
  return CANAIS_RELATORIO.map((c) => ({
    canal: c,
    rotulo: ROTULO_CANAL[c],
    valorCentavos: resumo.canais[c].totalCentavos,
    fracao: resumo.canais[c].participacao,
  }));
}

export function ticketMedio(totalCentavos: number, quantidade: number): number {
  return quantidade > 0 ? Math.round(totalCentavos / quantidade) : 0;
}
