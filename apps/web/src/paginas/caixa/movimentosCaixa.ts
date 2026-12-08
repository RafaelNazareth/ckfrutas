/**
 * Movimentos de caixa (doc 24): abertura com fundo de troco, sangria, suprimento e fechamento com conferência.
 * Chamadas à API (/api/caixa/*) + lógica pura das janelas (testada em movimentosCaixa.test.ts, sem DOM).
 *
 * PROVISÓRIO (doc 19 item 4): abrir o caixa não é obrigatório para vender (o Caixa só mostra um aviso);
 * a diferença do fechamento não bloqueia.
 * LIMITAÇÃO desta versão: sem internet, abrir/sangria/suprimento/fechar NÃO entram em fila — a tela mostra
 * "Precisa de internet para registrar" e a pessoa tenta de novo quando a conexão voltar. Os ids são gerados aqui
 * (uuid) e a API é idempotente, então tentar de novo com o mesmo id não duplica.
 */
import {
  FORMAS_PAGAMENTO,
  diferencaGaveta,
  formatarReais,
  type FormaPagamento,
  type ResumoGaveta,
  type SituacaoGaveta,
  type TipoMovimentoCaixa,
} from '@frutas/dominio';
import { ErroApi, api as apiReal, comQuery, mensagemDeErro, type Metodo } from '../../api/cliente.ts';
import { ROTULO_FORMA } from './carrinho.ts';

export type { ResumoGaveta, SituacaoGaveta, TipoMovimentoCaixa };

export interface MovimentoCaixaRegistrado {
  id: string;
  tipo: TipoMovimentoCaixa;
  valorCentavos: number;
  motivo: string | null;
  usuarioNome: string;
  criadoEm: string;
}

export interface ResumoSessaoCaixa {
  quantidadeVendas: number;
  totalVendasCentavos: number;
  porForma: Record<FormaPagamento, number>;
  porConta: { forma: FormaPagamento; contaRecebimento: string | null; valorCentavos: number }[];
  gaveta: ResumoGaveta;
  /** Só depois de fechada: contado − esperado gravado. */
  diferenca: { diferencaCentavos: number; situacao: SituacaoGaveta } | null;
}

/** Resposta de /api/caixa/* (`{ sessao }`). */
export interface SessaoCaixa {
  id: string;
  dispositivoId: string;
  abertaEm: string;
  abertaPorNome: string;
  fundoCentavos: number;
  fechadaEm: string | null;
  fechadaPorNome: string | null;
  contadoCentavos: number | null;
  esperadoCentavos: number | null;
  observacao: string | null;
  movimentos: MovimentoCaixaRegistrado[];
  resumo: ResumoSessaoCaixa;
}

export const ROTULO_MOVIMENTO: Record<TipoMovimentoCaixa, string> = {
  SANGRIA: 'Sangria',
  SUPRIMENTO: 'Suprimento',
};

export const SEM_INTERNET = 'Precisa de internet para registrar. Confira a conexão e tente de novo.';

// ---------- API ----------

type ChamarApi = <T>(metodo: Metodo, caminho: string, corpo?: unknown) => Promise<T>;

export interface CorpoAbrir {
  id: string;
  dispositivoId: string;
  dispositivoNome?: string;
  fundoCentavos: number;
}
export interface CorpoMovimento {
  id: string;
  sessaoId: string;
  tipo: TipoMovimentoCaixa;
  valorCentavos: number;
  motivo?: string;
}
export interface CorpoFechar {
  sessaoId: string;
  contadoCentavos: number;
  observacao?: string;
}

/** Chamadas à API; `chamar` trocável nos testes. */
export function chamadasCaixa(chamar: ChamarApi = apiReal) {
  const sessao = async (p: Promise<{ sessao: SessaoCaixa | null }>) => (await p).sessao;
  return {
    buscar: (dispositivoId: string) =>
      sessao(chamar('GET', comQuery('/api/caixa/sessao', { dispositivoId }))),
    abrir: async (c: CorpoAbrir) => (await sessao(chamar('POST', '/api/caixa/abrir', c)))!,
    movimentar: async (c: CorpoMovimento) => (await sessao(chamar('POST', '/api/caixa/movimentos', c)))!,
    fechar: async (c: CorpoFechar) => (await sessao(chamar('POST', '/api/caixa/fechar', c)))!,
  };
}

/** Texto do erro de uma ação do caixa: sem conexão → "Precisa de internet para registrar". */
export function mensagemAcaoCaixa(e: unknown): string {
  if (e instanceof ErroApi && e.status === 0) return SEM_INTERNET;
  if (e instanceof TypeError) return SEM_INTERNET; // fetch sem rede
  if (e instanceof ErroApi && e.status === 503) return 'O servidor não respondeu agora. Espere um pouco e tente de novo.';
  return mensagemDeErro(e);
}

// ---------- lógica das janelas ----------

export interface LinhaValor {
  chave: string;
  rotulo: string;
  valorCentavos: number;
}

/** Diferença ao vivo enquanto digita o dinheiro contado. null = ainda não digitou. */
export function situacaoDiferenca(
  contadoCentavos: number | null,
  esperadoCentavos: number,
): { situacao: SituacaoGaveta; texto: string; diferencaCentavos: number } | null {
  if (contadoCentavos === null || contadoCentavos < 0) return null;
  const { diferencaCentavos, situacao } = diferencaGaveta(contadoCentavos, esperadoCentavos);
  const valor = formatarReais(Math.abs(diferencaCentavos));
  const texto = situacao === 'CONFERE' ? 'Confere' : situacao === 'SOBRA' ? `Sobra ${valor}` : `Falta ${valor}`;
  return { situacao, texto, diferencaCentavos };
}

/** Conta da gaveta, na ordem em que se confere: fundo + vendas + suprimentos − sangrias = esperado. */
export function linhasGaveta(g: ResumoGaveta): (LinhaValor & { sinal: '' | '+' | '−' | '=' })[] {
  const linhas: (LinhaValor & { sinal: '' | '+' | '−' | '=' })[] = [
    { chave: 'fundo', rotulo: 'Fundo de troco', valorCentavos: g.fundoCentavos, sinal: '' },
    { chave: 'vendas', rotulo: 'Vendas em dinheiro', valorCentavos: g.vendasDinheiroCentavos, sinal: '+' },
  ];
  if (g.recebimentosFiadoDinheiroCentavos > 0) {
    linhas.push({ chave: 'fiado', rotulo: 'Fiado recebido em dinheiro', valorCentavos: g.recebimentosFiadoDinheiroCentavos, sinal: '+' });
  }
  linhas.push(
    { chave: 'suprimentos', rotulo: 'Suprimentos', valorCentavos: g.suprimentosCentavos, sinal: '+' },
    { chave: 'sangrias', rotulo: 'Sangrias', valorCentavos: g.sangriasCentavos, sinal: '−' },
  );
  if ((g.devolucoesDinheiroCentavos ?? 0) > 0) {
    linhas.push({ chave: 'devolucoes', rotulo: 'Devoluções em dinheiro', valorCentavos: g.devolucoesDinheiroCentavos ?? 0, sinal: '−' });
  }
  linhas.push({ chave: 'esperado', rotulo: 'Esperado na gaveta', valorCentavos: g.esperadoCentavos, sinal: '=' });
  return linhas;
}

/** Totais que não passam pela gaveta (conferir com as maquininhas e o caderno do fiado). */
export function linhasConferencia(r: Pick<ResumoSessaoCaixa, 'porForma'>): LinhaValor[] {
  return FORMAS_PAGAMENTO.filter((f) => f !== 'DINHEIRO').map((f) => ({
    chave: f,
    rotulo: ROTULO_FORMA[f],
    valorCentavos: r.porForma[f] ?? 0,
  }));
}

/** Conferência antes de enviar a sangria/suprimento. null = pode enviar. A API confere de novo. */
export function conferirValorMovimento(
  tipo: TipoMovimentoCaixa,
  valorCentavos: number | null,
  esperadoCentavos: number,
): string | null {
  if (valorCentavos === null) return 'Digite o valor.';
  if (valorCentavos <= 0) return 'Digite um valor maior que zero.';
  if (tipo === 'SANGRIA' && valorCentavos > esperadoCentavos) {
    return `A gaveta deveria ter ${formatarReais(Math.max(esperadoCentavos, 0))}. Confira o valor da sangria.`;
  }
  return null;
}
