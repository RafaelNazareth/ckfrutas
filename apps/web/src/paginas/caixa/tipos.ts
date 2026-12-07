/**
 * Tipos do caixa do balcão (contrato com apps/api/src/rotas/vendas.ts).
 * Dinheiro em centavos inteiros; quantidade em milésimos (1 kg = 1000, 1 un = 1000).
 */
import type { ContaRecebimento, FormaPagamento, Unidade } from '@frutas/dominio';

/** GET /api/caixa/catalogo → produtos[] */
export interface ProdutoCaixa {
  id: string;
  codigoCurto: number;
  eanLivrinho: string;
  nome: string;
  categoriaNome: string | null;
  unidade: Unidade;
  fracionavel: boolean;
  precoCentavos: number;
  codigosBarras: string[];
  esgotado: boolean;
  saldoMilesimos: number;
  /**
   * Aparece nas teclas rápidas do caixa (frutas soltas, sem código de barras). Opcional porque o catálogo
   * guardado no IndexedDB por uma versão antiga não tem o campo: ausente = false.
   */
  botaoCaixa?: boolean;
  /** Legado (emoji): não é mais mostrado. */
  icone?: string | null;
  /**
   * Foto do produto (`/api/loja/fotos/<uuid>`, a mesma do site). Ausente/null = mostra as iniciais.
   * Opcional porque o catálogo guardado por versão antiga não tem o campo.
   */
  fotoUrl?: string | null;
}

export interface CatalogoCaixa {
  versao: string;
  geradoEm: string;
  produtos: ProdutoCaixa[];
  contasRecebimento: { codigo: ContaRecebimento; rotulo: string }[];
  formasPagamento: FormaPagamento[];
}

export type RespostaCatalogo = { versao: string; alterado: false } | ({ alterado: true } & CatalogoCaixa);

/** Cliente guardado no caixa para venda fiada (só o necessário). */
export interface ClienteCaixa {
  id: string;
  nome: string;
  tipo: 'VAREJO' | 'ATACADO';
}

export interface ClientesGuardados {
  baixadoEm: string;
  clientes: ClienteCaixa[];
}

// ---------- Venda no formato do POST /api/vendas/sincronizar ----------

export interface ItemVendaEnvio {
  produtoId: string;
  quantidadeMilesimos: number;
  precoUnitarioCentavos: number;
  codigoLido?: string;
  origemPeso?: 'BALANCA' | 'DIGITADO';
}

export interface PagamentoEnvio {
  forma: FormaPagamento;
  valorCentavos: number;
  recebidoCentavos?: number;
  contaRecebimento?: ContaRecebimento;
}

export interface VendaEnvio {
  id: string;
  sequencia: number;
  criadaEm: string;
  /** Quem estava logado no caixa NO MOMENTO da venda (a sincronização pode acontecer com outro login). */
  usuarioId: string;
  clienteId?: string;
  descontoCentavos?: number;
  totalCentavos: number;
  observacao?: string;
  itens: ItemVendaEnvio[];
  pagamentos: PagamentoEnvio[];
}

export interface Conflito {
  tipo: string;
  descricao: string;
}

export interface ResultadoSync {
  id: string | null;
  status: 'APLICADA' | 'JA_APLICADA' | 'REJEITADA';
  motivo?: string;
  totalCentavos?: number;
  conflitos?: Conflito[];
  aviso?: string;
}

/**
 * Estados da venda na fila do caixa (doc 11 §11.3, simplificado):
 * PENDENTE → ENVIADA (APLICADA/JA_APLICADA) ou REJEITADA (visível, não reenvia sozinha).
 * REJEITADA → RESOLVIDA só por ação do operador, com justificativa (nunca some).
 * Não existe estado "ENVIANDO" gravado: se o app fechar no meio do envio, a venda continua PENDENTE
 * e o reenvio é seguro (o servidor responde JA_APLICADA).
 */
export type StatusFila = 'PENDENTE' | 'ENVIADA' | 'REJEITADA' | 'RESOLVIDA';

/** Linha de resumo para a tela (sem precisar abrir o payload). */
export interface ResumoVendaFila {
  quantidadeItens: number;
  trocoCentavos: number;
  formas: FormaPagamento[];
  clienteNome?: string;
  /** Nomes dos itens (para reconhecer a venda na lista de problemas). */
  descricao: string;
}

export interface VendaFila {
  id: string;
  sequencia: number;
  criadaEm: string;
  status: StatusFila;
  /** Exatamente o que vai ao servidor; nunca muda depois de gravado (o servidor compara o hash no reenvio). */
  payload: VendaEnvio;
  resumo: ResumoVendaFila;
  tentativas: number;
  ultimaTentativaEm?: string;
  ultimoErro?: string;
  enviadaEm?: string;
  motivo?: string;
  conflitos?: Conflito[];
  aviso?: string;
  resolvidaEm?: string;
  justificativa?: string;
}
