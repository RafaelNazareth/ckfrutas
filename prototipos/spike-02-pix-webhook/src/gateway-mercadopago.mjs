// Adaptador para o Mercado Pago (Orders API) — escolhido só para o spike, NÃO é decisão (D-04).
// ⚠ NÃO EXECUTADO: depende de credenciais de teste. Campos e status devem ser conferidos na
// documentação oficial (mercadopago.com.br/developers) no momento do teste.
// Sandbox: com payer.first_name = "APRO" o pedido Pix de teste é aprovado automaticamente (pesquisa de 28/10/2026).
const API = 'https://api.mercadopago.com';

export function criarGatewayMercadoPago({ accessToken, emailPagadorTeste = 'test_user@testuser.com', nomePagadorTeste = 'APRO' }) {
  async function chamar(caminho, opcoes = {}) {
    const res = await fetch(API + caminho, {
      ...opcoes,
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', ...opcoes.headers },
    });
    const corpo = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Mercado Pago ${res.status}: ${JSON.stringify(corpo)}`);
    return corpo;
  }

  return {
    async criarCobrancaPix({ pedidoId, valorCentavos, expiraEmMin, pagador }) {
      const valor = (valorCentavos / 100).toFixed(2);
      const order = await chamar('/v1/orders', {
        method: 'POST',
        // Chave de idempotência: repetir a criação (ex.: timeout) não gera duas cobranças.
        headers: { 'x-idempotency-key': `pedido-${pedidoId}` },
        body: JSON.stringify({
          type: 'online',
          processing_mode: 'automatic',
          external_reference: pedidoId,
          total_amount: valor,
          payer: { email: pagador?.email ?? emailPagadorTeste, first_name: pagador?.nome ?? nomePagadorTeste },
          transactions: { payments: [{ amount: valor, payment_method: { id: 'pix', type: 'bank_transfer' }, expiration_time: `PT${expiraEmMin}M` }] },
        }),
      });
      const metodo = order.transactions?.payments?.[0]?.payment_method ?? {};
      return { gatewayId: String(order.id), qrCode: metodo.qr_code, ticketUrl: metodo.ticket_url,
        expiraEm: order.transactions?.payments?.[0]?.date_of_expiration ?? null };
    },

    async consultar(gatewayId) {
      const order = await chamar(`/v1/orders/${encodeURIComponent(gatewayId)}`);
      return { status: traduzirStatus(order), bruto: { status: order.status, status_detail: order.status_detail } };
    },
  };
}

// Mapeamento conservador: só "aprovado" quando o pedido está processado/creditado.
export function traduzirStatus(order) {
  const s = order.status;
  const d = order.status_detail;
  if (s === 'processed' && (d === 'accredited' || !d)) return 'APROVADO';
  if (s === 'expired') return 'EXPIRADO';
  if (s === 'canceled' || s === 'cancelled' || s === 'refunded') return 'CANCELADO';
  if (s === 'failed') return 'RECUSADO';
  return 'PENDENTE';
}
