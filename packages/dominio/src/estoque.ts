import { ErroValorInvalido, type Milesimos } from './dinheiro.ts';

/**
 * Estoque como livro de movimentações (RN-EST-02). Quantidades em milésimos.
 */
export const TIPOS_MOVIMENTACAO = [
  'ENTRADA', // compra (RF-067)
  'VENDA_BALCAO',
  'VENDA_ATACADO',
  'VENDA_ONLINE',
  'CANCELAMENTO_VENDA',
  'DEVOLUCAO', // produto devolvido que volta ao estoque (RN-EST-02; regra fina pendente, Q-015)
  'PERDA',
  'AJUSTE',
] as const;
export type TipoMovimentacao = (typeof TIPOS_MOVIMENTACAO)[number];

export interface Movimentacao {
  produtoId: string;
  tipo: TipoMovimentacao;
  /** Positivo soma, negativo subtrai. */
  delta: Milesimos;
}

/** Sinal esperado do delta por tipo (AJUSTE pode ser + ou −). */
export function validarMovimentacao(m: Movimentacao): void {
  if (!(TIPOS_MOVIMENTACAO as readonly string[]).includes(m.tipo)) {
    throw new ErroValorInvalido(`tipo de movimentação inválido: ${String(m.tipo)}`);
  }
  if (!Number.isSafeInteger(m.delta) || m.delta === 0) {
    throw new ErroValorInvalido('a quantidade movimentada deve ser inteira e diferente de zero');
  }
  const deveSerPositivo = m.tipo === 'ENTRADA' || m.tipo === 'CANCELAMENTO_VENDA' || m.tipo === 'DEVOLUCAO';
  const deveSerNegativo = m.tipo.startsWith('VENDA_') || m.tipo === 'PERDA';
  if (deveSerPositivo && m.delta < 0) throw new ErroValorInvalido(`${m.tipo} deve aumentar o estoque`);
  if (deveSerNegativo && m.delta > 0) throw new ErroValorInvalido(`${m.tipo} deve diminuir o estoque`);
}

export function saldoEstoque(movimentacoes: readonly Movimentacao[], produtoId: string): Milesimos {
  return movimentacoes.filter((m) => m.produtoId === produtoId).reduce((acc, m) => acc + m.delta, 0);
}

export interface SituacaoSite {
  disponivel: Milesimos;
  /** Texto exibido no site (RN-EST-08: "Esgotado no momento"). */
  rotulo: 'DISPONIVEL' | 'ESGOTADO';
}

/**
 * Disponível online = saldo − reservado − margem de segurança, e nada se marcado como esgotado
 * manualmente (RF-068). Resposta da cliente à pergunta 5: mostrar "Esgotado no momento".
 */
export function situacaoNoSite(params: {
  saldo: Milesimos;
  reservado: Milesimos;
  margemSeguranca: Milesimos;
  esgotadoManual: boolean;
  vendidoOnline: boolean;
}): SituacaoSite {
  if (!params.vendidoOnline || params.esgotadoManual) return { disponivel: 0, rotulo: 'ESGOTADO' };
  const disponivel = Math.max(0, params.saldo - params.reservado - params.margemSeguranca);
  return { disponivel, rotulo: disponivel > 0 ? 'DISPONIVEL' : 'ESGOTADO' };
}
