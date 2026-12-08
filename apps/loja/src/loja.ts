import { PRAZO_RESERVA_MINUTOS, taxaEntregaProvisoria } from '@frutas/dominio';
import type { DadosLoja } from './logica/tipos.ts';

/**
 * Dados da loja mostrados no site. Vêm do catálogo (GET /api/loja/catalogo → `loja`), preenchidos pela cliente em
 * "Dados da loja" na retaguarda (doc 32, item A). Enquanto um dado estiver `null`, o site não mostra aquele dado
 * (nada de "a definir" para o comprador). No catálogo de exemplo (sem API) só vem o nome.
 */
interface EstadoLoja {
  nome: string;
  descricao: string;
  /** Só dígitos com DDD, ex.: '11988887777'. */
  whatsapp: string | null;
  endereco: string | null;
  horario: string | null;
  cnpj: string | null;
  politicaTroca: string | null;
  pagamentos: string[];
  /** Minutos que o pedido fica guardado esperando o pagamento (vem do servidor). */
  prazoReservaMinutos: number;
  retiradaAtiva: boolean;
  entregaAtiva: boolean;
  /** null = fórmula provisória por distância (Q-040). */
  taxaEntregaCentavos: number | null;
  pedidoMinimoCentavos: number;
  entregaObservacao: string | null;
}

const PADRAO: EstadoLoja = {
  nome: 'CK Frutas',
  descricao: 'Distribuidora de frutas frescas e congeladas',
  whatsapp: null,
  endereco: null,
  horario: null,
  cnpj: null,
  politicaTroca: null,
  pagamentos: ['PIX', 'CARTAO'],
  prazoReservaMinutos: PRAZO_RESERVA_MINUTOS,
  retiradaAtiva: true,
  entregaAtiva: true,
  taxaEntregaCentavos: null,
  pedidoMinimoCentavos: 0,
  entregaObservacao: null,
};

/** Lido direto pelos componentes; atualizado a cada carga do catálogo (o catálogo novo redesenha a tela). */
export const LOJA: EstadoLoja = { ...PADRAO };

export function aplicarDadosLoja(d: DadosLoja): void {
  Object.assign(LOJA, PADRAO, {
    nome: d.nome || PADRAO.nome,
    descricao: d.descricao ?? PADRAO.descricao,
    whatsapp: d.whatsapp ?? null,
    endereco: d.endereco ?? null,
    horario: d.horario ?? null,
    cnpj: d.cnpj ?? null,
    politicaTroca: d.politicaTroca ?? null,
    pagamentos: d.pagamentos?.length ? [...d.pagamentos] : PADRAO.pagamentos,
    prazoReservaMinutos: d.prazoReservaMinutos ?? PADRAO.prazoReservaMinutos,
    retiradaAtiva: d.retiradaAtiva ?? true,
    entregaAtiva: d.entregaAtiva ?? true,
    taxaEntregaCentavos: d.taxaEntregaCentavos ?? null,
    pedidoMinimoCentavos: d.pedidoMinimoCentavos ?? 0,
    entregaObservacao: d.entregaObservacao ?? null,
  });
}

export function opcoesDoSite() {
  return {
    pix: LOJA.pagamentos.includes('PIX'),
    cartao: LOJA.pagamentos.includes('CARTAO'),
    retirada: LOJA.retiradaAtiva,
    entrega: LOJA.entregaAtiva,
  };
}

/** "Pix ou cartão" ou só "Pix" (com o pix-manual o cartão fica desligado até integrar o banco). */
export function textoPagamento(): string {
  return opcoesDoSite().cartao ? 'Pix ou cartão' : 'Pix';
}

/** Taxa mostrada no site: a taxa única da loja ou, sem ela, a fórmula provisória (a API calcula igual). */
export function taxaEntregaSite(tipo: 'RETIRADA' | 'ENTREGA'): number {
  if (tipo === 'RETIRADA') return 0;
  return LOJA.taxaEntregaCentavos ?? taxaEntregaProvisoria('ENTREGA');
}

export function linkWhatsAppLoja(texto: string): string | null {
  return LOJA.whatsapp ? `https://wa.me/55${LOJA.whatsapp}?text=${encodeURIComponent(texto)}` : null;
}
