// Gateway falso para testar o fluxo sem credenciais. Ao "aprovar", envia um webhook assinado
// no mesmo formato do Mercado Pago para a URL configurada.
import { assinar } from './assinatura-mp.mjs';

export function criarGatewaySimulado({ segredo, urlWebhook = null, agora = () => new Date() }) {
  const cobrancas = new Map();
  let seq = 0;

  async function avisar(gatewayId) {
    if (!urlWebhook) return null;
    const requestId = `req-${++seq}`;
    const url = `${urlWebhook}?data.id=${gatewayId}&type=order`;
    return fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-request-id': requestId, 'x-signature': assinar({ dataId: gatewayId, requestId, segredo, ts: String(Math.floor(agora().getTime() / 1000)) }) },
      body: JSON.stringify({ id: `aviso-${seq}`, action: 'order.updated', type: 'order', data: { id: gatewayId } }),
    });
  }

  return {
    async criarCobrancaPix({ pedidoId, valorCentavos, expiraEmMin }) {
      const gatewayId = `sim${++seq}`;
      const expiraEm = new Date(agora().getTime() + expiraEmMin * 60000).toISOString();
      cobrancas.set(gatewayId, { pedidoId, valorCentavos, status: 'PENDENTE', expiraEm });
      return { gatewayId, qrCode: `00020126...SIMULADO...${gatewayId}`, ticketUrl: null, expiraEm };
    },
    async consultar(gatewayId) {
      const c = cobrancas.get(gatewayId);
      if (!c) throw new Error('cobrança inexistente');
      return { status: c.status };
    },
    // Controles de simulação
    async aprovar(gatewayId, { enviarAviso = true } = {}) {
      cobrancas.get(gatewayId).status = 'APROVADO';
      return enviarAviso ? avisar(gatewayId) : null;
    },
    async expirar(gatewayId) {
      cobrancas.get(gatewayId).status = 'EXPIRADO';
      return avisar(gatewayId);
    },
    avisar,
    definirUrlWebhook(url) { urlWebhook = url; },
  };
}
