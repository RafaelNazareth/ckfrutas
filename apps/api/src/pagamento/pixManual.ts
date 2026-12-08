import { ErroValorInvalido, gerarBrCodePix, txidDoPedido } from '@frutas/dominio';
import type { Executor } from '../banco.ts';
import { lerConfigLoja } from '../configLoja.ts';
import type { CobrancaCriada, GatewayPagamento, PedidoParaCobranca, StatusCobranca } from './gateway.ts';

/**
 * Pix pela CHAVE da loja, com confirmação MANUAL (doc 32, item B). `PAGAMENTO_GATEWAY=pix-manual`.
 * - O QR é um BR Code de verdade com o valor do pedido e o txid "CKPEDIDO<nº>": qualquer banco paga.
 * - Não há aviso do banco: a loja confere o extrato e clica "Confirmar recebimento" no painel de pedidos
 *   (POST /api/pedidos/:id/confirmar-pagamento), que segue o mesmo caminho do gateway (confirmarPagamento).
 * - Cartão não é aceito (precisa do banco/gateway integrado).
 * - A chave, o nome e a cidade vêm da configuração da loja (preenchida pela cliente).
 */
export class GatewayPixManual implements GatewayPagamento {
  readonly nome = 'pix-manual';
  readonly simulado = false;
  readonly confirmacaoManual = true;
  readonly formasAceitas = ['PIX'] as const;
  /** A loja demora mais para conferir do que um aviso automático: a reserva espera 1 hora. */
  readonly prazoReservaMinutos = 60;
  private banco: Executor | null = null;

  /** Chamado por criarApp: o gateway lê a configuração da loja no mesmo banco da API. */
  usarBanco(banco: Executor): void {
    this.banco = banco;
  }

  async criarCobranca(p: PedidoParaCobranca): Promise<CobrancaCriada> {
    if (p.pagamento !== 'PIX') throw new ErroValorInvalido('o cartão ainda não está disponível no site');
    if (!this.banco) throw new Error('GatewayPixManual sem banco');
    const c = await lerConfigLoja(this.banco);
    if (!c.pixChave) throw new ErroValorInvalido('a loja ainda não cadastrou a chave Pix');
    const copiaECola = gerarBrCodePix({
      chave: c.pixChave,
      nomeRecebedor: c.pixNomeRecebedor || c.nome,
      cidade: c.cidade || 'SAO PAULO',
      valorCentavos: p.totalCentavos,
      txid: txidDoPedido(p.numero),
    });
    return {
      id: `pixm-${p.codigo}`,
      publica: {
        gateway: this.nome,
        tipo: 'PIX',
        copiaECola,
        expiraEm: p.expiraEm.toISOString(),
        simulada: false,
        confirmacaoManual: true,
      },
    };
  }

  /** Sem consulta ao banco: a confirmação é feita pela loja no painel. */
  async consultarCobranca(_cobrancaId: string): Promise<StatusCobranca> {
    return 'PENDENTE';
  }

  idDaCobrancaNoAviso(_corpo: unknown): string | null {
    return null;
  }
}
