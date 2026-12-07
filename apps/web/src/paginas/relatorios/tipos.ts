/** Formatos de resposta de /api/relatorios/* (apps/api/src/rotas/relatorios.ts). */
import type { CanalRelatorio, FormaPagamento, MaisVendidos, PontoDia, ProdutoRelatorio, ResumoVendas } from '@frutas/dominio';
import type { SaldoCliente } from '../../api/tipos.ts';

export interface PeriodoResposta {
  de: string;
  ate: string;
  dias: number;
}

/** GET /api/relatorios/vendas */
export interface RelatorioVendas {
  periodo: PeriodoResposta;
  resumo: ResumoVendas;
  porDia: PontoDia[];
  formasPagamento: {
    balcao: Record<FormaPagamento, number>;
    site: { PIX: number; CARTAO: number };
  };
  recebimentosFiado: { totalCentavos: number; quantidade: number; porForma: { forma: string | null; valorCentavos: number }[] };
  cancelados: { balcao: { quantidade: number; totalCentavos: number }; site: { quantidade: number; totalCentavos: number } };
  descontoBalcaoCentavos: number;
  taxaEntregaSiteCentavos: number;
}

/** GET /api/relatorios/produtos */
export interface RelatorioProdutos {
  periodo: PeriodoResposta;
  canal: CanalRelatorio | null;
  ordem: 'valor' | 'quantidade' | 'nome';
  produtos: ProdutoRelatorio[];
  maisVendidos: MaisVendidos;
}

/** GET /api/relatorios/fiado */
export interface RelatorioFiado {
  totalAReceberCentavos: number;
  clientesDevendo: number;
  maiores: SaldoCliente[];
}
