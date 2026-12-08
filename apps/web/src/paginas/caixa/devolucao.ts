/**
 * Devolução parcial de itens (POST /api/vendas/:id/devolucoes). PROVISÓRIO: Q-015.
 * Contas de verdade ficam na API/dominio (calcularDevolucao); aqui só a montagem do pedido e uma prévia do valor.
 */
import { calcularDevolucao, ErroValorInvalido, UNIDADES, ehUnidade } from '@frutas/dominio';
import type { VendaDetalhe } from './fechamento.ts';

export interface ItemParaDevolver {
  id: string;
  nome: string;
  unidade: string;
  vendidoMilesimos: number;
  devolvidoMilesimos: number;
  /** Quanto ainda dá para devolver. */
  restanteMilesimos: number;
}

/** Itens da venda que ainda têm quantidade para devolver (precisa do id do item, vindo da API nova). */
export function itensParaDevolver(v: Pick<VendaDetalhe, 'itens'>): ItemParaDevolver[] {
  return v.itens
    .filter((i): i is typeof i & { id: string } => typeof i.id === 'string')
    .map((i) => {
      const devolvido = i.devolvidoMilesimos ?? 0;
      return {
        id: i.id,
        nome: i.nome,
        unidade: i.unidade,
        vendidoMilesimos: i.quantidadeMilesimos,
        devolvidoMilesimos: devolvido,
        restanteMilesimos: Math.max(0, i.quantidadeMilesimos - devolvido),
      };
    })
    .filter((i) => i.restanteMilesimos > 0);
}

export interface CorpoDevolucao {
  id: string;
  motivo: string;
  itens: { itemId: string; quantidadeMilesimos: number }[];
}

export type ResultadoDevolucao = { ok: true; corpo: CorpoDevolucao } | { ok: false; erros: Record<string, string> };

/**
 * Confere o básico e monta o corpo. `quantidades`: itemId → milésimos (null/0 = não devolve).
 * Erros: `motivo`, `itens` (nenhum escolhido) e `item.<id>` (passou do que resta / unidade inteira).
 */
export function montarDevolucao(
  itens: readonly ItemParaDevolver[],
  quantidades: Readonly<Record<string, number | null>>,
  motivo: string,
  id: string,
): ResultadoDevolucao {
  const erros: Record<string, string> = {};
  const escolhidos: CorpoDevolucao['itens'] = [];
  for (const i of itens) {
    const q = quantidades[i.id];
    if (q === null || q === undefined || q === 0) continue;
    if (q < 0) erros[`item.${i.id}`] = 'Quantidade inválida';
    else if (q > i.restanteMilesimos) erros[`item.${i.id}`] = 'Mais do que dá para devolver';
    else if (ehUnidade(i.unidade) && !UNIDADES[i.unidade].fracionavel && q % 1000 !== 0) {
      erros[`item.${i.id}`] = `Use número inteiro de ${UNIDADES[i.unidade].rotulo}`;
    } else escolhidos.push({ itemId: i.id, quantidadeMilesimos: q });
  }
  if (escolhidos.length === 0 && !Object.keys(erros).some((k) => k.startsWith('item.'))) {
    erros.itens = 'Escolha pelo menos um item e a quantidade';
  }
  const m = motivo.trim();
  if (m.length < 3) erros.motivo = 'Escreva o motivo (mínimo 3 letras)';
  if (Object.keys(erros).length) return { ok: false, erros };
  return { ok: true, corpo: { id, motivo: m, itens: escolhidos } };
}

/**
 * Prévia do valor que volta ao cliente (mesma conta da API, com o desconto rateado). null se não der para calcular.
 * A divisão entre as formas de pagamento a API faz (mesmo meio; ver dominio/devolucao.ts).
 */
export function previaValorDevolucao(v: VendaDetalhe, itens: CorpoDevolucao['itens']): number | null {
  if (itens.length === 0) return 0;
  try {
    return calcularDevolucao({
      subtotalVendaCentavos: v.subtotalCentavos,
      totalVendaCentavos: v.totalCentavos,
      itens: v.itens
        .filter((i) => typeof i.id === 'string')
        .map((i) => ({
          itemId: i.id!,
          nome: i.nome,
          unidade: i.unidade,
          quantidadeMilesimos: i.quantidadeMilesimos,
          subtotalCentavos: i.subtotalCentavos,
          devolvidoMilesimos: i.devolvidoMilesimos ?? 0,
        })),
      pagamentos: [
        {
          pagamentoId: 'total',
          forma: 'DINHEIRO',
          valorCentavos: v.totalCentavos,
          devolvidoCentavos: Math.min(v.totalCentavos, v.devolvidoCentavos ?? 0),
        },
      ],
      pedido: itens,
    }).valorCentavos;
  } catch (e) {
    if (e instanceof ErroValorInvalido) return null;
    throw e;
  }
}
