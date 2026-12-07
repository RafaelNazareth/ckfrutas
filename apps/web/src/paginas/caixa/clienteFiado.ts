/**
 * Atalho F4 "Cliente fiado": escolhe o cliente e já abre o pagamento em Fiado com ele.
 * Lógica pura (sem DOM) para dar para testar.
 */
import { filtrarClientes } from '../fiado/logica.ts';
import type { ClienteCaixa } from './tipos.ts';

export const MAX_CLIENTES_F4 = 8;

export type AcaoF4 = { tipo: 'ABRIR' } | { tipo: 'ERRO'; texto: string };

/** O que o F4 faz agora (venda vazia, peso pendente ou fiado indisponível viram mensagem). */
export function acaoDoF4(estado: { qtdItens: number; aguardandoPeso: string | null; clientes: readonly ClienteCaixa[] | null }): AcaoF4 {
  if (!estado.clientes || estado.clientes.length === 0) return { tipo: 'ERRO', texto: 'Fiado indisponível neste caixa' };
  if (estado.qtdItens === 0) return { tipo: 'ERRO', texto: 'Inclua pelo menos um item antes do fiado' };
  if (estado.aguardandoPeso) return { tipo: 'ERRO', texto: `Informe o peso de ${estado.aguardandoPeso} ou aperte Esc` };
  return { tipo: 'ABRIR' };
}

/** Clientes para a busca do F4: sem acento, quem tem o termo no nome primeiro, atacado antes. */
export function buscarClientesFiado(clientes: readonly ClienteCaixa[], termo: string): ClienteCaixa[] {
  return filtrarClientes(clientes, termo).slice(0, MAX_CLIENTES_F4);
}
