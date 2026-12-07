import { randomUUID } from 'node:crypto';
import type { CobrancaCriada, GatewayPagamento, PedidoParaCobranca, StatusCobranca } from './gateway.ts';

/**
 * Gateway SIMULADO (demonstração/desenvolvimento): nenhum dinheiro de verdade.
 * - Pix: copia-e-cola FALSO (texto legível com pedido e valor, sem o cabeçalho EMV do Pix): o site desenha um QR
 *   de verdade com ele, mas nenhum banco aceita como pagamento.
 * - Cartão: sem link (o site mostra o botão "simular pagamento").
 * - Estado em MEMÓRIA: reiniciar a API "esquece" as cobranças (consulta passa a responder PENDENTE e o pedido expira
 *   pela reserva). Aceitável para demonstração; um gateway real guarda o estado no próprio gateway.
 * O pagamento é simulado por POST /api/loja/pedidos/:codigo/simular-pagamento (só existe com este gateway).
 */
export class GatewaySimulado implements GatewayPagamento {
  readonly nome = 'simulado';
  readonly simulado = true;
  private readonly cobrancas = new Map<string, StatusCobranca>();

  async criarCobranca(p: PedidoParaCobranca): Promise<CobrancaCriada> {
    const id = `sim-${randomUUID()}`;
    this.cobrancas.set(id, 'PENDENTE');
    if (p.pagamento === 'PIX') {
      const valor = (p.totalCentavos / 100).toFixed(2).replace('.', ',');
      return {
        id,
        publica: {
          gateway: this.nome,
          tipo: 'PIX',
          // Lido pela câmera, mostra loja, pedido e valor; não é BR Code (sem cabeçalho EMV 000201): nenhum banco aceita.
          copiaECola: `CK FRUTAS - PIX DE DEMONSTRACAO - NAO PAGAR - PEDIDO ${p.numero} - R$ ${valor} - ${id}`,
          expiraEm: p.expiraEm.toISOString(),
          simulada: true,
        },
      };
    }
    return { id, publica: { gateway: this.nome, tipo: 'CARTAO', urlPagamento: null, simulada: true } };
  }

  async consultarCobranca(cobrancaId: string): Promise<StatusCobranca> {
    // Desconhecida = PENDENTE: nunca confirma o que o "gateway" não marcou como pago.
    return this.cobrancas.get(cobrancaId) ?? 'PENDENTE';
  }

  idDaCobrancaNoAviso(corpo: unknown): string | null {
    const id = (corpo as { cobrancaId?: unknown } | null)?.cobrancaId;
    return typeof id === 'string' && id.length > 0 && id.length <= 200 ? id : null;
  }

  marcarPago(cobrancaId: string): void {
    // Também vale para cobrança "esquecida" (API reiniciada): a demonstração continua.
    this.cobrancas.set(cobrancaId, 'PAGO');
  }
}
