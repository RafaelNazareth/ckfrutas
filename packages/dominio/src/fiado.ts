import { ErroValorInvalido, type Centavos } from './dinheiro.ts';
import { dataLocal, diaDaSemana, somarDias, type DataLocal } from './datas.ts';

/**
 * Fiado como LIVRO de lançamentos imutável (RN-FIA-02/03, doc 10).
 * Saldo devedor = Σ(SALDO_INICIAL, DEBITO, ESTORNO_PAGAMENTO) − Σ(PAGAMENTO, ESTORNO_DEBITO).
 *
 * Ciclo semanal do atacado (RN-FIA-12/13, resposta da cliente em 05/11/2026):
 *   entregas de terça a domingo → extrato na segunda → pagamento na segunda.
 *   O ciclo vai de TERÇA (inclusive) até a TERÇA seguinte (exclusive). Assim o pagamento
 *   feito na segunda entra no mesmo ciclo do extrato que ele quita, e o que sobrar
 *   vira o "saldo anterior" do ciclo seguinte.
 */

export const TIPOS_LANCAMENTO = [
  'SALDO_INICIAL',
  'DEBITO',
  'PAGAMENTO',
  'ESTORNO_PAGAMENTO',
  'ESTORNO_DEBITO',
] as const;
export type TipoLancamento = (typeof TIPOS_LANCAMENTO)[number];

export interface LancamentoFiado {
  id: string;
  clienteId: string;
  tipo: TipoLancamento;
  /** Sempre positivo; o sinal vem do tipo. */
  valor: Centavos;
  /** Instante ISO 8601 com fuso. */
  ocorridoEm: string;
  descricao?: string | undefined;
}

export function sinal(tipo: TipoLancamento): 1 | -1 {
  return tipo === 'PAGAMENTO' || tipo === 'ESTORNO_DEBITO' ? -1 : 1;
}

export function validarLancamento(l: Pick<LancamentoFiado, 'tipo' | 'valor'>): void {
  if (!TIPOS_LANCAMENTO.includes(l.tipo)) throw new ErroValorInvalido(`tipo de lançamento inválido: ${l.tipo}`);
  if (!Number.isSafeInteger(l.valor) || l.valor <= 0) throw new ErroValorInvalido('valor do lançamento deve ser positivo');
}

export function saldoDevedor(lancamentos: readonly LancamentoFiado[]): Centavos {
  return lancamentos.reduce((acc, l) => acc + sinal(l.tipo) * l.valor, 0);
}

export interface CicloSemanal {
  /** Terça-feira (inclusive). */
  inicio: DataLocal;
  /** Terça-feira seguinte (exclusive). */
  fimExclusivo: DataLocal;
  /** Domingo: último dia de entregas. */
  ultimoDiaEntregas: DataLocal;
  /** Segunda-feira: dia do extrato e do pagamento. */
  diaPagamento: DataLocal;
}

/** Ciclo que contém a data local informada. */
export function cicloSemanal(data: DataLocal): CicloSemanal {
  const dow = diaDaSemana(data); // 0=dom … 2=ter
  const diasDesdeTerca = (dow - 2 + 7) % 7;
  const inicio = somarDias(data, -diasDesdeTerca);
  return {
    inicio,
    fimExclusivo: somarDias(inicio, 7),
    ultimoDiaEntregas: somarDias(inicio, 5),
    diaPagamento: somarDias(inicio, 6),
  };
}

export interface ExtratoSemanal {
  clienteId: string;
  ciclo: CicloSemanal;
  saldoAnterior: Centavos;
  lancamentos: LancamentoFiado[];
  /**
   * Entregas LÍQUIDAS da semana: (DEBITO + SALDO_INICIAL) − ESTORNO_DEBITO.
   * Estorno de pagamento NÃO entra aqui (antes entrava pelo sinal e inflava "Entregas").
   */
  totalDebitos: Centavos;
  /**
   * Pagamentos LÍQUIDOS da semana: PAGAMENTO − ESTORNO_PAGAMENTO.
   * Pode ficar negativo se o estorno for de um pagamento de semana anterior.
   */
  totalCreditos: Centavos;
  /** Bruto: DEBITO + SALDO_INICIAL lançados no ciclo. */
  totalEntregas: Centavos;
  /** Bruto: ESTORNO_DEBITO lançados no ciclo. */
  totalEstornosEntrega: Centavos;
  /** Bruto: PAGAMENTO lançados no ciclo. */
  totalPagamentos: Centavos;
  /** Bruto: ESTORNO_PAGAMENTO lançados no ciclo. */
  totalEstornosPagamento: Centavos;
  /** Saldo ao final do ciclo (ou até agora, se o ciclo estiver em andamento). */
  saldoFinal: Centavos;
}

/**
 * Extrato do ciclo que contém `dataReferencia`.
 * Ex.: gerado na segunda, mostra as entregas de terça a domingo; se o cliente pagar na
 * própria segunda, o pagamento aparece aqui e o saldo restante passa para o próximo ciclo.
 */
export function gerarExtratoSemanal(
  clienteId: string,
  lancamentosDoCliente: readonly LancamentoFiado[],
  dataReferencia: DataLocal,
): ExtratoSemanal {
  const ciclo = cicloSemanal(dataReferencia);
  const doCliente = lancamentosDoCliente.filter((l) => l.clienteId === clienteId);
  const anteriores: LancamentoFiado[] = [];
  const doCiclo: LancamentoFiado[] = [];
  for (const l of doCliente) {
    const dia = dataLocal(l.ocorridoEm);
    if (dia < ciclo.inicio) anteriores.push(l);
    else if (dia < ciclo.fimExclusivo) doCiclo.push(l);
  }
  doCiclo.sort((a, b) => Date.parse(a.ocorridoEm) - Date.parse(b.ocorridoEm));
  const saldoAnterior = saldoDevedor(anteriores);
  const soma = (...tipos: TipoLancamento[]): Centavos =>
    doCiclo.filter((l) => tipos.includes(l.tipo)).reduce((a, l) => a + l.valor, 0);
  const totalEntregas = soma('DEBITO', 'SALDO_INICIAL');
  const totalEstornosEntrega = soma('ESTORNO_DEBITO');
  const totalPagamentos = soma('PAGAMENTO');
  const totalEstornosPagamento = soma('ESTORNO_PAGAMENTO');
  const totalDebitos = totalEntregas - totalEstornosEntrega;
  const totalCreditos = totalPagamentos - totalEstornosPagamento;
  return {
    clienteId,
    ciclo,
    saldoAnterior,
    lancamentos: doCiclo,
    totalDebitos,
    totalCreditos,
    totalEntregas,
    totalEstornosEntrega,
    totalPagamentos,
    totalEstornosPagamento,
    saldoFinal: saldoAnterior + totalDebitos - totalCreditos,
  };
}
