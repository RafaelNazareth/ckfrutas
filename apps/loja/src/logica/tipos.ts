/**
 * Contrato com a API (mesmos tipos do @frutas/dominio/pedidoOnline):
 * - catálogo público: GET /api/loja/catalogo (apps/api/src/rotas/loja.ts)
 * - pedido: POST /api/loja/pedidos, GET /api/loja/pedidos/:codigo
 * Dinheiro em centavos; quantidade em milésimos (1 kg = 1000, 1 un = 1000).
 */
import type { Unidade } from '@frutas/dominio';
import type { ItemGuardado } from './repetir.ts';
export type {
  CobrancaPublica,
  FormaPagamentoOnline,
  ItemPedidoPublico,
  NovoPedidoOnline,
  PedidoPublico,
  StatusPedido,
} from '@frutas/dominio';

export interface ProdutoLoja {
  id: string;
  codigoCurto: number;
  nome: string;
  categoria: string | null;
  unidade: Unidade;
  fracionavel: boolean;
  /** Preço de varejo. Atacado pelo site ainda em aberto (Q-037). */
  precoCentavos: number;
  icone: string | null;
  fotoUrl: string | null;
  descricao: string | null;
  /** Resposta da cliente (05/11, opção C): mostra "Esgotado no momento". */
  situacao: 'DISPONIVEL' | 'ESGOTADO';
}

export interface CatalogoLoja {
  geradoEm: string;
  loja: { nome: string };
  categorias: string[];
  produtos: ProdutoLoja[];
}

export interface ItemCarrinho {
  produtoId: string;
  quantidadeMilesimos: number;
}

/** O que o aparelho guarda de cada pedido feito (o pedido em si mora no servidor). */
export interface PedidoGuardado {
  codigo: string;
  numero: number;
  criadoEm: string;
  totalCentavos: number;
  /** Itens com o preço pago ("Pedir de novo"). Pedidos guardados antes de 08/12/2026 não têm: busca no servidor. */
  itens?: ItemGuardado[];
}
