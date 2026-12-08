/** Formatos das respostas de /api/fiscal/* (apps/api/src/rotas/fiscal.ts). Dinheiro em centavos. */
import type { AmbienteFiscal, Crt, DadosFiscais, ItemChecklist, PedidoNota, StatusNota } from '@frutas/dominio';

export interface ResumoNota {
  id: string;
  vendaId: string;
  vendaNumero: number;
  vendaCancelada: boolean;
  vendaEm: string;
  ambiente: AmbienteFiscal;
  semValorFiscal: boolean;
  emissor: string;
  serie: number;
  numero: number;
  status: StatusNota;
  statusRotulo: string;
  consumidor: string | null;
  totalCentavos: number;
  chave: string | null;
  protocolo: string | null;
  codigoRetorno: string | null;
  mensagem: string | null;
  tentativas: number;
  criadaEm: string;
  criadaPorNome: string | null;
  autorizadaEm: string | null;
  atualizadaEm: string;
  canceladaEm: string | null;
  canceladaPorNome: string | null;
  justificativaCancelamento: string | null;
  cancelamentoForaDoPrazo: boolean;
}

export interface NotaFiscal extends ResumoNota {
  qrCode: string | null;
  urlConsulta: string | null;
  pedido: PedidoNota;
  emitente: { razaoSocial: string | null; cnpj: string | null; inscricaoEstadual: string | null };
  temXml: boolean;
}

export interface ListaNotas {
  periodo: { de: string; ate: string };
  modoTeste: boolean;
  ambienteEfetivo: AmbienteFiscal;
  notas: ResumoNota[];
  porStatus: Record<StatusNota, number>;
  autorizadasDeVendaCancelada: number;
}

export interface VendaSemNota {
  vendaId: string;
  vendaNumero: number;
  vendaEm: string;
  totalCentavos: number;
  notaId: string | null;
  notaStatus: StatusNota | null;
  notaMensagem: string | null;
}

export interface ConfiguracaoFiscalApi {
  ambiente: AmbienteFiscal;
  cnpj: string | null;
  inscricaoEstadual: string | null;
  razaoSocial: string | null;
  crt: Crt | null;
  serie: number;
  proximoNumero: number;
  cscId: string | null;
  ambienteEfetivo: AmbienteFiscal;
  emissor: { nome: string; simulado: boolean };
  cscConfigurado: boolean;
  certificadoConfigurado: boolean;
  checklist: ItemChecklist[];
  produtosSemDadosFiscais: { id: string; nome: string; codigoCurto: number | null; faltando: string[] }[];
  atualizadaEm: string;
  atualizadaPorNome: string | null;
}

export interface CategoriaFiscal {
  id: string;
  nome: string;
  fiscal: DadosFiscais;
}

export interface FiscalProduto {
  produto: DadosFiscais;
  categoria: CategoriaFiscal | null;
  efetivo: DadosFiscais;
  faltando: string[];
}
