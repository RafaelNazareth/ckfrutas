import { TelaCaixa } from './Caixa.tsx';
import { TelaVendas } from './Vendas.tsx';

/**
 * Rota /caixa — venda no balcão, funciona offline (ADMIN e OPERADOR: venda.registrar).
 * API: GET /api/caixa/catalogo, POST /api/vendas/sincronizar. Fila no IndexedDB (useCaixa.ts / fila.ts).
 */
export function PaginaCaixa() {
  return <TelaCaixa />;
}

/** Rota /vendas — vendas do dia com totais por forma de pagamento (consulta.vendas). API: GET /api/vendas?data=, GET /api/vendas/:id, POST /api/vendas/:id/cancelar */
export function PaginaVendas() {
  return <TelaVendas />;
}
