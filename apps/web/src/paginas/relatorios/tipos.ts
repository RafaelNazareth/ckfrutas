/** Formatos de resposta de /api/relatorios/* (apps/api/src/rotas/relatorios.ts). */
import type {
  AVistaFiado,
  CanalRelatorio,
  DespesaPorCategoria,
  FormaPagamento,
  MaisVendidos,
  PontoDia,
  ProdutoRelatorio,
  RelatorioMargem,
  ResultadoPeriodo,
  ResumoVendas,
} from '@frutas/dominio';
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
  aVistaFiado: AVistaFiado;
  /** Mesmo número de dias, logo antes (comparação). */
  anterior: { periodo: { de: string; ate: string }; resumo: ResumoVendas; aVistaFiado: AVistaFiado };
}

/** GET /api/relatorios/margem */
export interface RelatorioMargemResposta extends RelatorioMargem {
  periodo: PeriodoResposta;
}

/** GET /api/relatorios/resultado */
export interface RelatorioResultado {
  periodo: PeriodoResposta;
  resultado: ResultadoPeriodo;
  detalhes: {
    vendasPorCanal: Record<CanalRelatorio, number>;
    devolucoes: { balcaoCanceladas: number; atacadoEstornos: number; siteCancelados: number };
    produtosSemCusto: number;
    receitaSemCustoCentavos: number;
    atacadoSemCustoCentavos: number;
    comprasNoPeriodoCentavos: number;
    despesasPorCategoria: DespesaPorCategoria[];
  };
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
