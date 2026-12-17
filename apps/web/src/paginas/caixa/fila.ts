/**
 * Envio da fila de vendas do caixa (doc 11 §11.3–11.4), sem dependência de tela:
 * - envia PENDENTES em ordem de sequência, em lotes (máx. 100 no servidor);
 * - APLICADA / JA_APLICADA → ENVIADA (guarda conflitos para aviso discreto);
 * - REJEITADA → REJEITADA com motivo: fica visível e NÃO é reenviada sozinha; não bloqueia as próximas;
 * - erro de rede ou HTTP 5xx → nada muda (só conta a tentativa); tenta de novo depois;
 * - HTTP 4xx do lote inteiro → para e devolve ERRO_LOTE (a tela pausa o envio automático, sem loop).
 * O payload gravado nunca é alterado: o reenvio é idêntico e o servidor responde JA_APLICADA (idempotência).
 */
import { ErroValorInvalido } from '@frutas/dominio';
import type { ArmazenamentoCaixa } from './armazenamento.ts';
import type { Conflito, ResultadoSync, VendaEnvio, VendaFila } from './tipos.ts';

export const TAMANHO_LOTE = 50;

export interface CorpoSincronizar {
  dispositivoId: string;
  dispositivoNome?: string;
  vendas: VendaEnvio[];
}

/** Chama POST /api/vendas/sincronizar. Erros devem trazer `status` (0 = sem rede), como o ErroApi. */
export type EnviarLote = (corpo: CorpoSincronizar) => Promise<{ resultados: ResultadoSync[] }>;

export type ResultadoSincronizacao =
  | { tipo: 'NADA' }
  | { tipo: 'OK'; enviadas: number; rejeitadas: VendaFila[]; comConflito: VendaFila[] }
  | { tipo: 'SEM_REDE'; mensagem: string; enviadas: number; rejeitadas: VendaFila[]; comConflito: VendaFila[] }
  | { tipo: 'ERRO_LOTE'; status: number; mensagem: string; enviadas: number; rejeitadas: VendaFila[]; comConflito: VendaFila[] };

/** Erro que vale tentar de novo depois (rede caiu, servidor fora ou com erro interno). */
export function ehErroTemporario(erro: unknown): boolean {
  const status = (erro as { status?: unknown } | null)?.status;
  return typeof status !== 'number' || status === 0 || status >= 500 || status === 408 || status === 429;
}

function mensagem(erro: unknown): string {
  return erro instanceof Error && erro.message ? erro.message : 'erro desconhecido';
}

/** Aplica a resposta do servidor às vendas enviadas (função pura). Vendas sem resposta continuam PENDENTES. */
export function aplicarResultados(
  enviadas: readonly VendaFila[],
  resultados: readonly ResultadoSync[],
  agora: string,
): { atualizadas: VendaFila[]; confirmadas: number; rejeitadas: VendaFila[]; comConflito: VendaFila[] } {
  const porId = new Map(resultados.filter((r) => r.id).map((r) => [r.id!, r]));
  const atualizadas: VendaFila[] = [];
  const rejeitadas: VendaFila[] = [];
  const comConflito: VendaFila[] = [];
  let confirmadas = 0;
  for (const v of enviadas) {
    const r = porId.get(v.id);
    const base: VendaFila = { ...v, tentativas: v.tentativas + 1, ultimaTentativaEm: agora };
    if (!r) {
      atualizadas.push({ ...base, ultimoErro: 'o servidor não respondeu sobre esta venda' });
      continue;
    }
    const conflitos: Conflito[] = (r.conflitos ?? []).filter((c) => c.tipo !== 'OPERACAO_REJEITADA');
    if (r.status === 'REJEITADA') {
      const nova: VendaFila = { ...base, status: 'REJEITADA', motivo: r.motivo ?? 'rejeitada pelo servidor', conflitos, ultimoErro: undefined };
      if (r.aviso) nova.aviso = r.aviso;
      atualizadas.push(nova);
      rejeitadas.push(nova);
    } else {
      const nova: VendaFila = { ...base, status: 'ENVIADA', enviadaEm: agora, conflitos, ultimoErro: undefined };
      if (r.aviso) nova.aviso = r.aviso;
      atualizadas.push(nova);
      confirmadas++;
      if (conflitos.length > 0) comConflito.push(nova);
    }
  }
  return { atualizadas, confirmadas, rejeitadas, comConflito };
}

export function dividirEmLotes<T>(lista: readonly T[], tamanho: number): T[][] {
  const lotes: T[][] = [];
  for (let i = 0; i < lista.length; i += tamanho) lotes.push(lista.slice(i, i + tamanho));
  return lotes;
}

/** Vendas já enviadas ficam no aparelho por este tempo (conferência do dia/semana); depois saem. */
export const DIAS_GUARDAR_ENVIADAS = 30;

export async function sincronizarFila(
  arm: ArmazenamentoCaixa,
  enviar: EnviarLote,
  opcoes: { dispositivoNome?: string; tamanhoLote?: number; agora?: () => Date } = {},
): Promise<ResultadoSincronizacao> {
  const agora = opcoes.agora ?? (() => new Date());
  const pendentes = await arm.listarVendas('PENDENTE');
  if (pendentes.length === 0) return { tipo: 'NADA' };
  const dispositivoId = await arm.dispositivoId();

  let enviadas = 0;
  const rejeitadas: VendaFila[] = [];
  const comConflito: VendaFila[] = [];

  for (const lote of dividirEmLotes(pendentes, opcoes.tamanhoLote ?? TAMANHO_LOTE)) {
    const corpo: CorpoSincronizar = { dispositivoId, vendas: lote.map((v) => v.payload) };
    if (opcoes.dispositivoNome) corpo.dispositivoNome = opcoes.dispositivoNome;
    let resposta: { resultados: ResultadoSync[] };
    try {
      resposta = await enviar(corpo);
    } catch (erro) {
      const quando = agora().toISOString();
      await arm.atualizarVendas(
        lote.map((v) => ({ ...v, tentativas: v.tentativas + 1, ultimaTentativaEm: quando, ultimoErro: mensagem(erro) })),
      );
      if (ehErroTemporario(erro)) return { tipo: 'SEM_REDE', mensagem: mensagem(erro), enviadas, rejeitadas, comConflito };
      const status = (erro as { status: number }).status;
      return { tipo: 'ERRO_LOTE', status, mensagem: mensagem(erro), enviadas, rejeitadas, comConflito };
    }
    const r = aplicarResultados(lote, resposta.resultados ?? [], agora().toISOString());
    await arm.atualizarVendas(r.atualizadas);
    enviadas += r.confirmadas;
    rejeitadas.push(...r.rejeitadas);
    comConflito.push(...r.comConflito);
  }
  // Higiene (achado infra-06): o histórico já enviado não fica para sempre no aparelho da loja.
  try {
    await arm.podarEnviadas(new Date(agora().getTime() - DIAS_GUARDAR_ENVIADAS * 86_400_000).toISOString());
  } catch {
    // falhar a limpeza não pode atrapalhar a venda
  }
  return { tipo: 'OK', enviadas, rejeitadas, comConflito };
}

/** Operador dá a venda rejeitada por resolvida (ex.: lançou de outro jeito). Não apaga: guarda a justificativa. */
export function resolverRejeitada(v: VendaFila, justificativa: string, agora: string): VendaFila {
  const j = justificativa.trim();
  if (v.status !== 'REJEITADA') throw new Error('só venda rejeitada pode ser dada por resolvida'); // erro de programação
  if (j.length < 3) throw new ErroValorInvalido('Escreva o motivo (mínimo 3 letras)');
  return { ...v, status: 'RESOLVIDA', resolvidaEm: agora, justificativa: j };
}

/**
 * Só uma sincronização por vez, mesmo com duas abas (Web Locks quando houver; senão, trava na própria aba).
 * Se já houver uma em andamento, devolve null sem esperar.
 */
let ocupadoNestaAba = false;
export async function comExclusao<T>(fn: () => Promise<T>): Promise<T | null> {
  if (ocupadoNestaAba) return null;
  ocupadoNestaAba = true;
  try {
    const locks = (globalThis.navigator as Navigator | undefined)?.locks;
    if (locks?.request) {
      return await locks.request('frutas-caixa-sync', { ifAvailable: true }, async (lock) => (lock ? fn() : null));
    }
    return await fn();
  } finally {
    ocupadoNestaAba = false;
  }
}
