/**
 * Painel de pedidos do site (GET /api/pedidos, POST /api/pedidos/:id/status — apps/api/src/rotas/pedidos.ts).
 * Regras de status vêm do servidor (`proximosStatus`, mesma regra de @frutas/dominio/pedidoOnline).
 */
import type { ItemPedidoPublico, PedidoPublico, StatusPedido } from '@frutas/dominio';

export interface EventoPedido {
  de: StatusPedido | null;
  para: StatusPedido;
  quem: string;
  quando: string;
  detalhe: string | null;
}

/** Item com a foto do produto (GET /api/pedidos manda `fotoUrl`; `icone` é legado e não aparece mais). */
export type ItemPedidoPainel = ItemPedidoPublico & { fotoUrl?: string | null };

export interface PedidoPainel extends Omit<PedidoPublico, 'cliente' | 'itens'> {
  id: string;
  itens: ItemPedidoPainel[];
  cliente: { nome: string; telefone: string };
  rotuloStatus: string;
  observacao: string | null;
  pagoEm: string | null;
  atualizadoEm: string;
  estornoPendente: boolean;
  cancelamento: { motivo: string; quando?: string; por?: string | null } | null;
  proximosStatus: StatusPedido[];
  eventos: EventoPedido[];
  /** Pix pela chave ainda não confirmado: mostra "Confirmar recebimento do Pix" (doc 32 item B). */
  podeConfirmarPagamento?: boolean;
}

export interface ResumoPedidos {
  porStatus: Record<StatusPedido, number>;
  novosASeparar: number;
  quantidadePagosHoje: number;
  totalPagoHojeCentavos: number;
}

export type Aba = 'FAZER' | 'PAGAMENTO' | 'CONCLUIDOS';

const STATUS_DA_ABA: Record<Aba, StatusPedido[]> = {
  FAZER: ['PAGO', 'SEPARANDO', 'A_CAMINHO', 'PRONTO_RETIRADA'],
  PAGAMENTO: ['AGUARDANDO_PAGAMENTO'],
  CONCLUIDOS: ['ENTREGUE', 'CANCELADO', 'EXPIRADO'],
};

/** "A fazer": o mais antigo primeiro (fila de separação). Demais: o mais recente primeiro. */
export function pedidosDaAba(pedidos: readonly PedidoPainel[], aba: Aba): PedidoPainel[] {
  const lista = pedidos.filter((p) => STATUS_DA_ABA[aba].includes(p.status));
  return lista.sort((a, b) => (aba === 'FAZER' ? a.criadoEm.localeCompare(b.criadoEm) : b.criadoEm.localeCompare(a.criadoEm)));
}

export function contarAba(pedidos: readonly PedidoPainel[], aba: Aba): number {
  return pedidos.filter((p) => STATUS_DA_ABA[aba].includes(p.status)).length;
}

/** Texto do botão de cada próximo passo (o que a pessoa da loja faz). */
export const ROTULO_ACAO: Partial<Record<StatusPedido, string>> = {
  SEPARANDO: 'Começar a separar',
  A_CAMINHO: 'Saiu para entrega',
  PRONTO_RETIRADA: 'Pronto para retirar',
  ENTREGUE: 'Marcar como entregue',
  CANCELADO: 'Cancelar pedido',
};

export function seloDoStatus(s: StatusPedido): 'ok' | 'alerta' | 'perigo' | 'neutro' {
  if (s === 'PAGO') return 'alerta';
  if (s === 'ENTREGUE') return 'ok';
  if (s === 'CANCELADO' || s === 'EXPIRADO') return 'perigo';
  return 'neutro';
}

/** Link de conversa no WhatsApp com o número do cliente (só dígitos, com 55) e uma mensagem pronta. */
export function linkWhatsAppCliente(telefone: string, numeroPedido: number, mensagem?: string): string | null {
  const d = telefone.replace(/\D/g, '');
  if (d.length < 10) return null;
  const texto = encodeURIComponent(mensagem ?? `Olá! Aqui é da CK Frutas, sobre o seu pedido nº ${numeroPedido}.`);
  return `https://wa.me/55${d}?text=${texto}`;
}

/**
 * Aviso de cada etapa, pronto para a equipe mandar no WhatsApp com um toque (wa.me, sem custo e sem API paga).
 * Quando a loja contratar a API oficial do WhatsApp (Fase 3), o mesmo texto pode ser enviado automaticamente.
 * Aguardando pagamento e expirado não têm aviso: o próprio site mostra.
 */
export function mensagemDoStatus(
  p: Pick<PedidoPainel, 'status' | 'numero' | 'cliente' | 'temItemPorPeso' | 'cancelamento' | 'estornoPendente'>,
): string | null {
  const nome = p.cliente.nome.trim().split(/\s+/)[0] ?? '';
  const ola = `Olá${nome ? `, ${nome}` : ''}! Aqui é da CK Frutas.`;
  const n = `nº ${p.numero}`;
  const peso = p.temItemPorPeso ? ' Os itens por quilo foram pesados; se houver diferença no valor, a gente acerta com você.' : '';
  switch (p.status) {
    case 'PAGO':
      return `${ola} Recebemos o pagamento do seu pedido ${n} e já vamos separar.`;
    case 'SEPARANDO':
      return `${ola} Já estamos separando o seu pedido ${n}.`;
    case 'PRONTO_RETIRADA':
      return `${ola} Seu pedido ${n} está pronto para retirar. É só informar o número no balcão.${peso}`;
    case 'A_CAMINHO':
      return `${ola} Seu pedido ${n} saiu para entrega.${peso}`;
    case 'ENTREGUE':
      return `${ola} Pedido ${n} entregue. Obrigado pela compra!`;
    case 'CANCELADO': {
      const motivo = p.cancelamento?.motivo ? ` Motivo: ${p.cancelamento.motivo}.` : '';
      const devolucao = p.estornoPendente ? ' Vamos devolver o valor pago pelo mesmo meio de pagamento.' : '';
      return `${ola} Infelizmente o seu pedido ${n} foi cancelado.${motivo}${devolucao}`;
    }
    default:
      return null;
  }
}
