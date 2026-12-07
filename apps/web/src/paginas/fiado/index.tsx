/**
 * Módulo FIADO / ATACADO. Rotas (src/rotas.tsx):
 *   /fiado            → PaginaFiado ("quem deve")          API: GET /api/fiado/saldos
 *   /fiado/entrega    → PaginaLancarEntrega (DEBITO)        API: POST /api/clientes/:id/lancamentos
 *   /fiado/pagamento  → PaginaReceberPagamento (PAGAMENTO)  API: POST /api/clientes/:id/lancamentos
 * Ambas as telas de lançamento aceitam `?cliente=<id>` para vir com o cliente escolhido.
 */
export { PaginaQuemDeve as PaginaFiado } from './QuemDeve.tsx';
export { PaginaLancarEntrega } from './LancarEntrega.tsx';
export { PaginaReceberPagamento } from './ReceberPagamento.tsx';
