/**
 * Vendas do dia (GET /api/vendas?data=) e o "fechamento do caixa": totais por forma e por maquininha,
 * na ordem em que a Ketlyn confere no fim do dia.
 */
import { ehUnidade, FORMAS_PAGAMENTO, UNIDADES, type FormaPagamento } from '@frutas/dominio';
import { formatarQuantidade } from '../../formatos.ts';
import { ROTULO_FORMA, rotuloConta } from './carrinho.ts';

export interface VendaResumo {
  id: string;
  canal: string;
  status: 'CONCLUIDA' | 'CANCELADA' | string;
  sequencia: number;
  dispositivoNome: string | null;
  usuarioNome: string;
  clienteId: string | null;
  clienteNome: string | null;
  subtotalCentavos: number;
  descontoCentavos: number;
  totalCentavos: number;
  trocoCentavos: number;
  observacao: string | null;
  criadaEm: string;
  recebidaEm: string;
  canceladaEm: string | null;
  canceladaPorNome: string | null;
  motivoCancelamento: string | null;
  /** Soma das devoluções parciais (Q-015). Opcional enquanto houver API sem o campo. */
  devolvidoCentavos?: number;
}

export interface VendaDoDia extends VendaResumo {
  quantidadeItens: number;
  formas: FormaPagamento[];
}

export interface TotaisDia {
  quantidadeVendas: number;
  totalCentavos: number;
  descontoCentavos: number;
  trocoCentavos: number;
  porForma: Record<FormaPagamento, number>;
  porConta: { forma: FormaPagamento; contaRecebimento: string | null; valorCentavos: number }[];
  canceladas: { quantidade: number; totalCentavos: number };
  /** Devoluções parciais feitas no dia (já descontadas do total e das formas). */
  devolucoes?: { quantidade: number; totalCentavos: number };
}

export interface RespostaVendasDia {
  data: string;
  vendas: VendaDoDia[];
  totais: TotaisDia;
}

/** GET /api/vendas/:id */
export interface VendaDetalhe extends VendaResumo {
  itens: {
    /** Id do item (para devolver). Opcional enquanto houver API sem o campo. */
    id?: string;
    devolvidoMilesimos?: number;
    produtoId: string;
    nome: string;
    unidade: string;
    codigoCurto: number;
    quantidadeMilesimos: number;
    precoUnitarioCentavos: number;
    precoCadastroCentavos: number | null;
    subtotalCentavos: number;
    codigoLido: string | null;
    origemPeso: string | null;
  }[];
  pagamentos: { forma: FormaPagamento; valorCentavos: number; recebidoCentavos: number | null; contaRecebimento: string | null }[];
  devolucoes?: DevolucaoRegistrada[];
}

/** Devolução parcial gravada (POST /api/vendas/:id/devolucoes; Q-015). */
export interface DevolucaoRegistrada {
  id: string;
  motivo: string;
  valorCentavos: number;
  usuarioNome: string;
  criadaEm: string;
  itens: { itemId: string; nome: string; unidade: string; quantidadeMilesimos: number }[];
  pagamentos: { forma: FormaPagamento; valorCentavos: number }[];
}

export interface LinhaFechamento {
  chave: string;
  rotulo: string;
  valorCentavos: number;
}

/** Uma linha por forma (todas, mesmo zeradas — o fechamento impresso fica sempre igual). */
export function linhasPorForma(t: TotaisDia): LinhaFechamento[] {
  return FORMAS_PAGAMENTO.map((f) => ({ chave: f, rotulo: ROTULO_FORMA[f], valorCentavos: t.porForma[f] ?? 0 }));
}

/**
 * Conferência das maquininhas/contas: cartão e Pix por conta (somando débito + crédito na mesma maquininha
 * em linhas separadas, como sai no extrato da maquininha). Dinheiro e fiado não entram.
 */
export function linhasPorConta(t: TotaisDia): LinhaFechamento[] {
  return t.porConta
    .filter((p) => p.forma !== 'DINHEIRO' && p.forma !== 'FIADO' && p.valorCentavos !== 0)
    .map((p) => ({
      chave: `${p.forma}:${p.contaRecebimento ?? '-'}`,
      rotulo: `${ROTULO_FORMA[p.forma]} · ${p.contaRecebimento ? rotuloConta(p.contaRecebimento) : 'sem conta informada'}`,
      valorCentavos: p.valorCentavos,
    }))
    .sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR'));
}

/** Total por maquininha/conta somando todas as formas (o que deve cair em cada conta). */
export function totalPorConta(t: TotaisDia): LinhaFechamento[] {
  const soma = new Map<string, number>();
  for (const p of t.porConta) {
    if (p.forma === 'DINHEIRO' || p.forma === 'FIADO' || !p.contaRecebimento) continue;
    soma.set(p.contaRecebimento, (soma.get(p.contaRecebimento) ?? 0) + p.valorCentavos);
  }
  return [...soma.entries()]
    .map(([conta, v]) => ({ chave: conta, rotulo: rotuloConta(conta), valorCentavos: v }))
    .sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR'));
}

/** "1 cancelada" / "2 canceladas" */
export function plural(n: number, singular: string, pluralTexto = singular + 's'): string {
  return `${n} ${n === 1 ? singular : pluralTexto}`;
}

/** Contagem da lista do dia sem confundir com o resumo: "5 vendas válidas · 1 cancelada". */
export function textoQuantidadeVendas(vendas: readonly Pick<VendaResumo, 'status'>[]): string {
  const canceladas = vendas.filter((v) => v.status === 'CANCELADA').length;
  const validas = vendas.length - canceladas;
  if (canceladas === 0) return plural(validas, 'venda');
  return `${plural(validas, 'venda válida', 'vendas válidas')} · ${plural(canceladas, 'cancelada')}`;
}

/**
 * Quantidade com unidade e plural quando a abreviação é a palavra inteira ("21 copos", "1 copo");
 * abreviações (kg, un, cx…) ficam como estão.
 * PENDENTE: o ideal é o próprio dominio (descreverQuantidade) fazer o plural; enquanto isso, só no caixa.
 */
export function quantidadeComUnidade(milesimos: number, unidade: string | undefined): string {
  const texto = formatarQuantidade(milesimos, unidade);
  if (!unidade || !ehUnidade(unidade)) return texto;
  const u = UNIDADES[unidade];
  return u.abreviacao === u.rotulo && milesimos !== 1000 && texto.endsWith(' ' + u.abreviacao) ? texto + 's' : texto;
}
