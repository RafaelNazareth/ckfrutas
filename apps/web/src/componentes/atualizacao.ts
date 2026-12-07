/**
 * Regra de atualização do app (doc 11, "Atualização do app com fila não vazia"):
 * a nova versão só é ativada quando a fila de vendas do caixa estiver vazia.
 * Função pura — a contagem vem de fora (IndexedDB do caixa).
 */
export type DecisaoAtualizacao = { pode: true } | { pode: false; mensagem: string };

/** `pendentes`: vendas PENDENTES na fila do caixa; `null` = não foi possível conferir. */
export function decidirAtualizacao(pendentes: number | null): DecisaoAtualizacao {
  if (pendentes === null || !Number.isInteger(pendentes) || pendentes < 0) {
    return { pode: false, mensagem: 'Não foi possível conferir as vendas pendentes. Tente de novo em instantes.' };
  }
  if (pendentes === 0) return { pode: true };
  const texto = pendentes === 1 ? '1 venda pendente' : `${pendentes} vendas pendentes`;
  return { pode: false, mensagem: `Envie as vendas pendentes antes de atualizar (${texto}).` };
}
