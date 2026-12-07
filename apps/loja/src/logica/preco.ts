import { formatarReais, totalItem } from '@frutas/dominio';
import type { ProdutoLoja } from './tipos.ts';

/**
 * Linha de apoio do preço no cartão, no costume dos supermercados ("A unid. sai por…"):
 * no item por peso, quanto custa o menor pedido do site (½ kg), com a mesma conta do caixa (totalItem).
 */
export function apoioDoPreco(p: Pick<ProdutoLoja, 'unidade' | 'fracionavel' | 'precoCentavos'>): string | null {
  if (!p.fracionavel) return null;
  const meio = totalItem({ unidade: p.unidade, quantidadeMilesimos: 500, precoUnitarioCentavos: p.precoCentavos });
  return `½ kg sai por ${formatarReais(meio)}`;
}
