import type { CobrancaPublica, FormaPagamentoOnline } from '@frutas/dominio';
import { GatewaySimulado } from './simulado.ts';
import { GatewayPixManual } from './pixManual.ts';
import type { Executor } from '../banco.ts';

/**
 * Gateway de pagamento TROCÁVEL. A cliente ainda não escolheu o gateway (doc 12, doc 20 §3.5): por enquanto só existe
 * o SIMULADO e o Pix pela chave da loja com confirmação manual (pix-manual, doc 32). Regras de segurança (CLAUDE.md, spike-02):
 * - dados de cartão NUNCA passam pelo servidor: no cartão, o gateway devolve um link/checkout dele (urlPagamento);
 * - o aviso (webhook) é só um aviso: o status é confirmado chamando `consultarCobranca` no gateway.
 *
 * Para plugar um gateway real depois (Mercado Pago, Rede, Cielo, InfinitePay, C6…):
 *   1. criar `src/pagamento/<nome>.ts` com uma classe que implementa `GatewayPagamento` (credenciais só do .env);
 *   2. acrescentar o `case '<nome>'` em `gatewayPorNome` abaixo;
 *   3. configurar no painel do gateway o webhook para `POST /api/loja/webhook/<nome>`;
 *   4. `idDaCobrancaNoAviso` extrai do corpo do aviso só o id da cobrança (o resto do corpo é ignorado).
 */

export type StatusCobranca = 'PENDENTE' | 'PAGO' | 'RECUSADO' | 'EXPIRADO';

/** O que o gateway precisa saber do pedido para emitir a cobrança. */
export interface PedidoParaCobranca {
  codigo: string;
  numero: number;
  totalCentavos: number;
  pagamento: FormaPagamentoOnline;
  /** A cobrança não deve valer além da reserva do estoque. */
  expiraEm: Date;
  descricao: string;
}

export interface CobrancaCriada {
  /** Id da cobrança no gateway (guardado em pedido_online.cobranca_id). */
  id: string;
  /** O que o site mostra ao cliente (guardado em pedido_online.cobranca_dados). */
  publica: CobrancaPublica;
}

export interface GatewayPagamento {
  /** Nome usado na URL do webhook e gravado no pedido. */
  readonly nome: string;
  /** true só no simulado: habilita POST /api/loja/pedidos/:codigo/simular-pagamento. */
  readonly simulado: boolean;
  criarCobranca(pedido: PedidoParaCobranca): Promise<CobrancaCriada>;
  /** Fonte da verdade do pagamento (nunca o corpo do webhook). */
  consultarCobranca(cobrancaId: string): Promise<StatusCobranca>;
  /** Do corpo do aviso, só o id da cobrança a consultar (null = aviso irrelevante/irreconhecível). */
  idDaCobrancaNoAviso(corpo: unknown): string | null;
  /** Só no simulado: marca a cobrança como paga "no gateway". */
  marcarPago?(cobrancaId: string): void;
  /** Formas que o site pode oferecer (ausente = Pix e cartão). */
  readonly formasAceitas?: readonly FormaPagamentoOnline[];
  /** true = a loja confirma o recebimento no painel (Pix pela chave; doc 32 item B). */
  readonly confirmacaoManual?: boolean;
  /** Prazo da reserva esperando o pagamento (ausente = PRAZO_RESERVA_MINUTOS do domínio). */
  readonly prazoReservaMinutos?: number;
  /** Gateway que precisa ler a configuração da loja no banco da API (chamado por criarApp). */
  usarBanco?(banco: Executor): void;
}

/** Formas de pagamento que o site pode oferecer com este gateway. */
export function formasAceitas(g: GatewayPagamento): readonly FormaPagamentoOnline[] {
  return g.formasAceitas ?? ['PIX', 'CARTAO'];
}

export const GATEWAYS_DISPONIVEIS = ['simulado', 'pix-manual'] as const;

/** Escolhe o gateway pela variável PAGAMENTO_GATEWAY (padrão: simulado). Valor desconhecido = erro ao subir. */
export function gatewayPorNome(nome: string | undefined): GatewayPagamento {
  const n = (nome ?? '').trim().toLowerCase() || 'simulado';
  switch (n) {
    case 'simulado':
      return new GatewaySimulado();
    case 'pix-manual':
      return new GatewayPixManual();
    // case 'mercadopago': return new GatewayMercadoPago(process.env.MERCADOPAGO_TOKEN!);  ← exemplo futuro
    default:
      throw new Error(
        `PAGAMENTO_GATEWAY desconhecido: "${nome}". Valores aceitos: ${GATEWAYS_DISPONIVEIS.join(', ')}.`,
      );
  }
}
