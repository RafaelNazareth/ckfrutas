/**
 * NFC-e no caixa (doc 31): emitir depois de concluir a venda, SEM nunca bloquear a venda.
 * Sem internet (ou a venda ainda na fila), o pedido de nota fica guardado neste computador com o CPF/CNPJ digitado e
 * é tentado de novo pela janela "Nota fiscal" (botão no rodapé). A retaguarda também vê a venda em "Vendas sem nota".
 */
import { ErroApi } from '../../api/cliente.ts';

export interface NotaPendenteCaixa {
  vendaId: string;
  /** Número da venda no caixa (para mostrar). */
  sequencia: number;
  /** CPF/CNPJ como digitado (o servidor valida). */
  documento: string | null;
  /** ISO de quando ficou pendente. */
  desde: string;
}

export const CHAVE_NOTAS_PENDENTES = 'ckfrutas.caixa.notasPendentes';
/** Não acumula para sempre: as mais antigas saem (continuam em "Vendas sem nota" na retaguarda). */
export const MAXIMO_PENDENTES = 50;

type Armazem = Pick<Storage, 'getItem' | 'setItem'> | null;

export function lerNotasPendentes(s: Armazem): NotaPendenteCaixa[] {
  try {
    const bruto = s?.getItem(CHAVE_NOTAS_PENDENTES);
    const lista = bruto ? (JSON.parse(bruto) as unknown) : [];
    return Array.isArray(lista)
      ? lista.filter((p): p is NotaPendenteCaixa => !!p && typeof p.vendaId === 'string' && typeof p.sequencia === 'number')
      : [];
  } catch {
    return [];
  }
}

function gravar(s: Armazem, lista: NotaPendenteCaixa[]): void {
  try {
    s?.setItem(CHAVE_NOTAS_PENDENTES, JSON.stringify(lista));
  } catch {
    /* sem armazenamento: a retaguarda ainda vê a venda em "Vendas sem nota" */
  }
}

export function guardarNotaPendente(s: Armazem, p: NotaPendenteCaixa): NotaPendenteCaixa[] {
  const lista = [...lerNotasPendentes(s).filter((x) => x.vendaId !== p.vendaId), p].slice(-MAXIMO_PENDENTES);
  gravar(s, lista);
  return lista;
}

export function tirarNotaPendente(s: Armazem, vendaId: string): NotaPendenteCaixa[] {
  const lista = lerNotasPendentes(s).filter((x) => x.vendaId !== vendaId);
  gravar(s, lista);
  return lista;
}

export type FalhaEmissao =
  /** Sem rede ou venda ainda não chegou ao servidor: guarda e tenta depois. */
  | 'TENTAR_DEPOIS'
  /** O servidor recusou por regra (CPF inválido, venda cancelada, já tem nota…): não adianta repetir igual. */
  | 'RECUSADA';

export function classificarFalhaEmissao(e: unknown): FalhaEmissao {
  if (e instanceof ErroApi && (e.status === 400 || e.status === 403 || e.status === 409)) return 'RECUSADA';
  return 'TENTAR_DEPOIS';
}

/**
 * Situação devolvida pela API que pede nova tentativa daqui (o emissor não respondeu). REJEITADA não entra: tentar
 * igual dá o mesmo resultado; o ADMIN corrige o cadastro e emite de novo em Notas fiscais.
 */
export function notaFicouPendente(status: string): boolean {
  return status === 'PENDENTE';
}
