/**
 * Módulo estoque.
 * /estoque — saldo por produto, histórico, perdas/ajustes, marcar esgotado.
 *   API: GET /api/produtos (saldoMilesimos), GET /api/estoque/:produtoId/movimentacoes, POST /api/estoque/ajustes,
 *        POST /api/produtos/:id/esgotado
 * /estoque/compra — lançar compra (entrada). API: GET/POST /api/fornecedores, POST /api/compras
 */
export { PaginaEstoque } from './PaginaEstoque.tsx';
export { PaginaLancarCompra } from './PaginaLancarCompra.tsx';
