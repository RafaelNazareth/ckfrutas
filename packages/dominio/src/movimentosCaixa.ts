/**
 * Movimentos de caixa do PDV: abertura com fundo de troco, sangria (retirada), suprimento (reforço de troco)
 * e fechamento com conferência do dinheiro contado x esperado. Doc 24.
 *
 * PROVISÓRIO (doc 19 item 4 — a cliente ainda não decidiu as regras):
 * - abrir o caixa NÃO é obrigatório para vender (só aparece um aviso);
 * - a diferença no fechamento (sobra/falta) NÃO bloqueia nada: só fica registrada;
 * - sangria não pode passar do dinheiro esperado na gaveta naquele momento;
 * - ADMIN e OPERADOR podem abrir, fazer sangria/suprimento e fechar (ver permissoes.ts).
 *
 * Recebimento de fiado em dinheiro: o modelo de dados atual NÃO diz em qual gaveta o dinheiro entrou
 * (lancamento_fiado não tem dispositivo nos pagamentos lançados na retaguarda, e a data pode ser retroativa).
 * Por isso a API ainda NÃO soma esses recebimentos; o campo existe aqui para quando der para identificar.
 */
import { ErroValorInvalido, type Centavos } from './dinheiro.ts';

export const TIPOS_MOVIMENTO_CAIXA = ['SANGRIA', 'SUPRIMENTO'] as const;
export type TipoMovimentoCaixa = (typeof TIPOS_MOVIMENTO_CAIXA)[number];

/** Tamanho máximo do motivo da sangria/suprimento (texto curto, ex.: "depósito no banco"). */
export const MAX_MOTIVO_MOVIMENTO_CAIXA = 120;

export interface MovimentoCaixa {
  tipo: TipoMovimentoCaixa;
  valorCentavos: Centavos;
}

export interface EntradaGaveta {
  /** Fundo de troco na abertura. */
  fundoCentavos: Centavos;
  /** Dinheiro das vendas do balcão (valor do pagamento em dinheiro aplicado à venda, já sem o troco). */
  vendasDinheiroCentavos: Centavos;
  /** Recebimentos de fiado em dinheiro nesta gaveta (hoje a API não informa: ver comentário do arquivo). */
  recebimentosFiadoDinheiroCentavos?: Centavos;
  /** Dinheiro devolvido a clientes (devolução parcial, Q-015) saindo desta gaveta. */
  devolucoesDinheiroCentavos?: Centavos;
  movimentos: readonly MovimentoCaixa[];
}

export interface ResumoGaveta {
  fundoCentavos: Centavos;
  vendasDinheiroCentavos: Centavos;
  recebimentosFiadoDinheiroCentavos: Centavos;
  suprimentosCentavos: Centavos;
  sangriasCentavos: Centavos;
  /** Devoluções pagas em dinheiro por esta gaveta (opcional no tipo; calcularGaveta sempre preenche). */
  devolucoesDinheiroCentavos?: Centavos;
  /** fundo + vendas em dinheiro + recebimentos de fiado + suprimentos − sangrias − devoluções em dinheiro. */
  esperadoCentavos: Centavos;
}

export type SituacaoGaveta = 'CONFERE' | 'SOBRA' | 'FALTA';

function exigirCentavos(valor: number, nome: string, minimo = 0): void {
  if (!Number.isSafeInteger(valor)) throw new ErroValorInvalido(`${nome} deve ser inteiro em centavos (recebido: ${valor})`);
  if (valor < minimo) {
    throw new ErroValorInvalido(minimo > 0 ? `${nome} precisa ser maior que zero` : `${nome} não pode ser negativo`);
  }
}

export function ehTipoMovimentoCaixa(v: unknown): v is TipoMovimentoCaixa {
  return typeof v === 'string' && (TIPOS_MOVIMENTO_CAIXA as readonly string[]).includes(v);
}

/** Soma do dinheiro que ficou na gaveta pelas vendas: só pagamentos em DINHEIRO (o valor já vem sem o troco). */
export function dinheiroDasVendas(pagamentos: readonly { forma: string; valorCentavos: Centavos }[]): Centavos {
  let soma = 0;
  for (const p of pagamentos) {
    if (p.forma !== 'DINHEIRO') continue;
    exigirCentavos(p.valorCentavos, 'valor do pagamento em dinheiro');
    soma += p.valorCentavos;
  }
  return soma;
}

/** Fundo de troco: zero ou mais (abrir sem fundo é permitido). */
export function validarFundoTroco(fundoCentavos: Centavos): Centavos {
  exigirCentavos(fundoCentavos, 'fundo de troco');
  return fundoCentavos;
}

/** Valida sangria/suprimento: valor > 0; motivo opcional, curto, aparado (vazio vira null). */
export function validarMovimentoCaixa(m: { tipo: TipoMovimentoCaixa; valorCentavos: Centavos; motivo?: string | null }): {
  tipo: TipoMovimentoCaixa;
  valorCentavos: Centavos;
  motivo: string | null;
} {
  if (!ehTipoMovimentoCaixa(m.tipo)) throw new ErroValorInvalido(`tipo de movimento inválido: ${String(m.tipo)}`);
  exigirCentavos(m.valorCentavos, m.tipo === 'SANGRIA' ? 'valor da sangria' : 'valor do suprimento', 1);
  const motivo = m.motivo?.trim() || null;
  if (motivo && motivo.length > MAX_MOTIVO_MOVIMENTO_CAIXA) {
    throw new ErroValorInvalido(`motivo muito longo (máximo ${MAX_MOTIVO_MOVIMENTO_CAIXA} letras)`);
  }
  return { tipo: m.tipo, valorCentavos: m.valorCentavos, motivo };
}

/** Dinheiro esperado na gaveta agora. Pode dar negativo (ex.: venda cancelada depois da sangria): é um fato a conferir. */
export function calcularGaveta(e: EntradaGaveta): ResumoGaveta {
  exigirCentavos(e.fundoCentavos, 'fundo de troco');
  exigirCentavos(e.vendasDinheiroCentavos, 'dinheiro das vendas');
  const fiado = e.recebimentosFiadoDinheiroCentavos ?? 0;
  exigirCentavos(fiado, 'recebimentos de fiado em dinheiro');
  const devolucoes = e.devolucoesDinheiroCentavos ?? 0;
  exigirCentavos(devolucoes, 'devoluções em dinheiro');
  let suprimentos = 0;
  let sangrias = 0;
  for (const m of e.movimentos) {
    const v = validarMovimentoCaixa(m);
    if (v.tipo === 'SUPRIMENTO') suprimentos += v.valorCentavos;
    else sangrias += v.valorCentavos;
  }
  return {
    fundoCentavos: e.fundoCentavos,
    vendasDinheiroCentavos: e.vendasDinheiroCentavos,
    recebimentosFiadoDinheiroCentavos: fiado,
    suprimentosCentavos: suprimentos,
    sangriasCentavos: sangrias,
    devolucoesDinheiroCentavos: devolucoes,
    esperadoCentavos: e.fundoCentavos + e.vendasDinheiroCentavos + fiado + suprimentos - sangrias - devolucoes,
  };
}

/** Diferença do fechamento: contado − esperado (positivo = sobra, negativo = falta). PROVISÓRIO: não bloqueia. */
export function diferencaGaveta(
  contadoCentavos: Centavos,
  esperadoCentavos: Centavos,
): { diferencaCentavos: Centavos; situacao: SituacaoGaveta } {
  exigirCentavos(contadoCentavos, 'dinheiro contado');
  if (!Number.isSafeInteger(esperadoCentavos)) throw new ErroValorInvalido('dinheiro esperado deve ser inteiro em centavos');
  const diferencaCentavos = contadoCentavos - esperadoCentavos;
  return {
    diferencaCentavos,
    situacao: diferencaCentavos === 0 ? 'CONFERE' : diferencaCentavos > 0 ? 'SOBRA' : 'FALTA',
  };
}

/** PROVISÓRIO (doc 19 item 4): a sangria não pode tirar mais do que o dinheiro esperado na gaveta. */
export function conferirSangria(valorCentavos: Centavos, esperadoCentavos: Centavos): void {
  if (valorCentavos > esperadoCentavos) {
    const reais = (c: number) => (c / 100).toFixed(2).replace('.', ',');
    throw new ErroValorInvalido(
      `a sangria (R$ ${reais(valorCentavos)}) é maior que o dinheiro esperado na gaveta (R$ ${reais(Math.max(esperadoCentavos, 0))}); confira o valor`,
    );
  }
}
