/**
 * Formatos de resposta da API (apps/api/src/rotas/*.ts), conferidos em 05/11/2026.
 * Dinheiro sempre em centavos inteiros; quantidade em milésimos (1 kg = 1000).
 * Se a API mudar, ajuste aqui (o outro agente pode estar mexendo na API).
 */
import type { Acao, Perfil, TipoLancamento, Unidade } from '@frutas/dominio';

export interface UsuarioLogado {
  id: string;
  nome: string;
  login: string;
  perfil: Perfil;
  /** Permissões efetivas (matriz + ajustes da ADMIN, doc 32 item G). Ausente em sessões guardadas antes disso. */
  permissoes?: Acao[];
}

/** POST /api/auth/login */
export interface RespostaLogin {
  token: string;
  usuario: UsuarioLogado;
}

/** GET /api/clientes, GET /api/clientes/:id */
export interface Cliente {
  id: string;
  nome: string;
  tipo: 'VAREJO' | 'ATACADO';
  responsavel: string | null;
  telefone: string | null;
  documento: string | null;
  endereco: string | null;
  observacao: string | null;
  cicloCobranca: 'SEMANAL' | 'A_VISTA';
  ativo: boolean;
  criadoEm: string;
}

/** GET /api/fiado/saldos ("quem deve") */
export interface SaldoCliente {
  clienteId: string;
  nome: string;
  tipo: 'VAREJO' | 'ATACADO';
  saldoCentavos: number;
  ultimoLancamentoEm: string;
}

/** GET /api/clientes/:id/lancamentos */
export interface Lancamento {
  id: string;
  clienteId: string;
  tipo: TipoLancamento;
  valor: number; // centavos (atenção: o campo se chama `valor`, não `valorCentavos`)
  descricao?: string;
  formaPagamento: string | null;
  estornaId: string | null;
  usuarioNome: string;
  ocorridoEm: string;
}

/** GET /api/produtos, GET /api/produtos/:id */
export interface Produto {
  id: string;
  codigoCurto: number;
  eanLivrinho: string;
  nome: string;
  categoriaId: string | null;
  categoriaNome: string | null;
  unidade: Unidade;
  precoCentavos: number;
  precoAtacadoCentavos: number | null;
  ativo: boolean;
  vendidoOnline: boolean;
  esgotadoManual: boolean;
  margemSegurancaMilesimos: number;
  descricaoSite: string | null;
  codigosBarras: string[];
  /** Tecla rápida: aparece como botão no caixa (agrupado por categoriaNome). */
  botaoCaixa: boolean;
  /** Legado (emoji do botão): não é mais editado nem mostrado; a tela usa `fotoUrl` ou as iniciais. */
  icone: string | null;
  /**
   * Foto do produto (a mesma do site): caminho público tipo `/api/loja/fotos/<uuid>`, imutável. null = sem foto
   * (mostra as iniciais). Opcional enquanto houver API sem o campo.
   */
  fotoUrl?: string | null;
  versao: number;
  saldoMilesimos: number;
  reservadoMilesimos: number;
  site: unknown;
  atualizadoEm: string;
  /** Estoque mínimo em milésimos (null = sem mínimo). Opcional enquanto houver API sem o campo. */
  estoqueMinimoMilesimos?: number | null;
  /** Saldo igual ou abaixo do mínimo (dominio/estoque.ts abaixoDoMinimo). */
  abaixoDoMinimo?: boolean;
}
