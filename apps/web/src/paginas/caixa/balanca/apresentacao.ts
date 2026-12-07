/**
 * Textos e decisões da tela sobre a balança (puros, testados): indicador da barra, o que mostrar ao vivo
 * e o que o Enter faz quando o caixa está esperando o peso.
 */
import type { ModoBalanca } from './config.ts';
import type { EstadoBalanca } from './motor.ts';
import type { SituacaoPeso } from './protocolos.ts';

export type NivelBalanca = 'ok' | 'neutro' | 'alerta' | 'perigo';

/** Indicador da barra do caixa. null = sem balança configurada (não mostra nada). */
export function indicadorBalanca(modo: ModoBalanca, e: Pick<EstadoBalanca, 'conexao'>): { nivel: NivelBalanca; texto: string } | null {
  if (modo === 'NENHUMA') return null;
  const nome = modo === 'SIMULADA' ? 'Balança simulada' : 'Balança';
  switch (e.conexao) {
    case 'CONECTADA':
      return { nivel: 'ok', texto: nome };
    case 'CONECTANDO':
      return { nivel: 'neutro', texto: `${nome}: conectando…` };
    case 'SEM_RESPOSTA':
      return { nivel: 'alerta', texto: `${nome} não responde` };
    case 'PERDIDA':
      return { nivel: 'alerta', texto: `${nome} desconectada` };
    case 'DESLIGADA':
      return { nivel: 'alerta', texto: `${nome} desligada` };
  }
}

/** A balança está pronta para dar o peso? (CONECTADA e respondendo) */
export function balancaPronta(modo: ModoBalanca, e: Pick<EstadoBalanca, 'conexao'>): boolean {
  return modo !== 'NENHUMA' && e.conexao === 'CONECTADA';
}

/** Texto curto ao lado do peso ao vivo. */
export function textoSituacao(s: SituacaoPeso | null): string {
  if (!s) return 'Aguardando a balança…';
  switch (s.tipo) {
    case 'ESTAVEL':
      return 'Peso estável';
    case 'ESTABILIZANDO':
    case 'INSTAVEL':
      return 'Estabilizando…';
    case 'SEM_PESO':
      return 'Coloque o produto na balança';
    case 'NEGATIVO':
      return 'Peso negativo: tire o produto e zere a balança';
    case 'SOBRECARGA':
      return 'Peso acima da capacidade da balança';
    case 'ERRO':
      return `Resposta não reconhecida (${s.motivo})`;
  }
}

/** Peso para mostrar ao vivo (milésimos), ou null quando não há número. */
export function pesoAoVivo(s: SituacaoPeso | null): number | null {
  return s && (s.tipo === 'ESTAVEL' || s.tipo === 'ESTABILIZANDO') ? s.milesimos : null;
}

/** Peso estável e positivo, pronto para entrar na venda; null = ainda não. */
export function pesoConfirmavel(s: SituacaoPeso | null): number | null {
  return s?.tipo === 'ESTAVEL' && s.milesimos > 0 ? s.milesimos : null;
}

/** Enter com o campo vazio esperando a balança: inclui o peso estável ou diz por que ainda não dá. */
export function confirmarPesoDaBalanca(s: SituacaoPeso | null): { tipo: 'INCLUIR'; milesimos: number } | { tipo: 'ESPERAR'; texto: string } {
  const p = pesoConfirmavel(s);
  if (p !== null) return { tipo: 'INCLUIR', milesimos: p };
  if (!s || s.tipo === 'ESTABILIZANDO' || s.tipo === 'INSTAVEL') return { tipo: 'ESPERAR', texto: 'Aguarde o peso estabilizar (ou digite o peso)' };
  return { tipo: 'ESPERAR', texto: textoSituacao(s) };
}
