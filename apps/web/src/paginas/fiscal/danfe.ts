/**
 * DANFE NFC-e simplificado (o "cupom" da nota), montado a partir da nota devolvida pela API. Lógica pura: serve à
 * folha HTML (FolhaDanfe.tsx, impressão pelo Windows) e à bobina ESC/POS (caixa/impressora/escpos.ts).
 *
 * Divisões do DANFE NFC-e (Manual do DANFE NFC-e): emitente · itens · totais e pagamento · consulta pela chave ·
 * consumidor · identificação e protocolo · QR Code. Em teste/homologação leva "SEM VALOR FISCAL" em destaque.
 * PENDENTE (Q-FIS-07): endereço do emitente e "tributos totais incidentes (Lei 12.741/2012)" — dependem do contador.
 */
import { formatarChaveAcesso, formatarReais, type FormaPagamento } from '@frutas/dominio';
import { formatarDataHora } from '../../formatos.ts';
import type { NotaFiscal } from './tipos.ts';

export const ROTULO_PAGAMENTO: Record<FormaPagamento, string> = {
  DINHEIRO: 'Dinheiro',
  PIX: 'Pix',
  CARTAO_DEBITO: 'Cartão de débito',
  CARTAO_CREDITO: 'Cartão de crédito',
  FIADO: 'Crédito loja (fiado)',
};

/** Consulta pública da NFC-e na SEFAZ-SP. */
export const CONSULTA_SEFAZ_SP = {
  PRODUCAO: 'https://www.nfce.fazenda.sp.gov.br/consulta',
  HOMOLOGACAO: 'https://www.homologacao.nfce.fazenda.sp.gov.br/consulta',
} as const;

export interface ItemDanfe {
  descricao: string;
  /** "Cód. 12 · 1,235 KG x R$ 6,99" */
  detalhe: string;
  valorCentavos: number;
}

export interface Danfe {
  /** Faixa de aviso (null só em produção). */
  aviso: string | null;
  emitente: string[];
  titulo: string;
  itens: ItemDanfe[];
  quantidadeItens: number;
  totalProdutosCentavos: number;
  descontoCentavos: number;
  totalCentavos: number;
  pagamentos: { rotulo: string; valorCentavos: number }[];
  trocoCentavos: number;
  consulta: string;
  chave: string;
  consumidor: string;
  identificacao: string;
  protocolo: string | null;
  qrCode: string | null;
  cancelada: boolean;
}

function quantidade(milesimos: number): string {
  if (milesimos % 1000 === 0) return String(milesimos / 1000);
  return `${Math.trunc(milesimos / 1000)},${String(milesimos % 1000).padStart(3, '0')}`;
}

const reais = (c: number) => formatarReais(c).replace(/\s/g, ' ');

export function avisoAmbiente(ambiente: NotaFiscal['ambiente']): string | null {
  if (ambiente === 'TESTE') return 'NOTA DE TESTE — SEM VALOR FISCAL';
  if (ambiente === 'HOMOLOGACAO') return 'EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO — SEM VALOR FISCAL';
  return null;
}

export function montarDanfe(n: NotaFiscal): Danfe {
  const p = n.pedido;
  const e = n.emitente;
  const emitente = [
    e.razaoSocial ?? 'CK Frutas (razão social não cadastrada)',
    `CNPJ: ${e.cnpj ?? 'não cadastrado'}${e.inscricaoEstadual ? `  IE: ${e.inscricaoEstadual}` : ''}`,
  ];
  const consulta =
    n.ambiente === 'TESTE'
      ? 'Nota de teste: não existe na SEFAZ (não consulte).'
      : `Consulte pela chave de acesso em ${n.urlConsulta ?? CONSULTA_SEFAZ_SP[n.ambiente]}`;
  return {
    aviso: avisoAmbiente(n.ambiente),
    emitente,
    titulo: 'DANFE NFC-e — Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica',
    itens: p.itens.map((i) => ({
      descricao: i.descricao,
      detalhe: `Cód. ${i.codigo} · ${quantidade(i.quantidadeMilesimos)} ${i.unidadeComercial} x ${reais(i.valorUnitarioCentavos)}`,
      valorCentavos: i.valorBrutoCentavos,
    })),
    quantidadeItens: p.itens.length,
    totalProdutosCentavos: p.totalProdutosCentavos,
    descontoCentavos: p.descontoCentavos,
    totalCentavos: p.totalCentavos,
    pagamentos: p.pagamentos.map((g) => ({ rotulo: ROTULO_PAGAMENTO[g.forma], valorCentavos: g.valorCentavos })),
    trocoCentavos: p.trocoCentavos,
    consulta,
    chave: n.chave ? formatarChaveAcesso(n.chave) : '',
    consumidor: n.consumidor ? `CONSUMIDOR ${n.consumidor.length > 14 ? 'CNPJ' : 'CPF'}: ${n.consumidor}` : 'CONSUMIDOR NÃO IDENTIFICADO',
    identificacao: `NFC-e nº ${String(n.numero).padStart(9, '0')}  Série ${String(n.serie).padStart(3, '0')}  ${formatarDataHora(n.autorizadaEm ?? n.criadaEm)}`,
    protocolo: n.protocolo ? `Protocolo de autorização: ${n.protocolo}  ${formatarDataHora(n.autorizadaEm)}` : null,
    qrCode: n.qrCode,
    cancelada: n.status === 'CANCELADA',
  };
}

/** Só nota autorizada (ou em contingência) tem DANFE para imprimir. */
export function temDanfe(n: Pick<NotaFiscal, 'status' | 'chave'>): boolean {
  return (n.status === 'AUTORIZADA' || n.status === 'CONTINGENCIA' || n.status === 'CANCELADA') && !!n.chave;
}
