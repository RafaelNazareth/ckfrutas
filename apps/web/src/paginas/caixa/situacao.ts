/**
 * Indicador único de situação na barra do caixa (doc 18 §18.3): verde quando está tudo bem; só "fala" quando
 * há problema. Os detalhes (armazenamento, catálogo, fila) ficam na janela que abre ao clicar.
 */
import type { Conexao } from './useCaixa.ts';

export type NivelSituacao = 'ok' | 'neutro' | 'alerta' | 'perigo';

export interface EntradaSituacao {
  conexao: Conexao;
  pendentes: number;
  rejeitadas: number;
}

export interface Situacao {
  nivel: NivelSituacao;
  texto: string;
}

const vendas = (n: number) => (n === 1 ? '1 venda' : `${n} vendas`);

/**
 * Prioridade: venda recusada (precisa de ação) > sem internet > fila esperando > conectando > tudo enviado.
 * Sem internet com fila: o texto diz quantas estão guardadas (o operador sabe que nada se perdeu).
 */
export function situacaoDoCaixa({ conexao, pendentes, rejeitadas }: EntradaSituacao): Situacao {
  if (rejeitadas > 0) return { nivel: 'perigo', texto: `${vendas(rejeitadas)} com problema` };
  if (conexao === 'OFFLINE') {
    return { nivel: 'perigo', texto: pendentes > 0 ? `Sem internet · ${vendas(pendentes)} guardada${pendentes === 1 ? '' : 's'}` : 'Sem internet' };
  }
  if (pendentes > 0) return { nivel: 'alerta', texto: `${vendas(pendentes)} aguardando envio` };
  if (conexao === 'VERIFICANDO') return { nivel: 'neutro', texto: 'Conectando…' };
  return { nivel: 'ok', texto: 'Tudo enviado' };
}
