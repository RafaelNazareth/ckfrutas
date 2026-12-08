import { ErroValorInvalido, type Centavos } from './dinheiro.ts';

/**
 * Cupom de desconto do site (doc 32 item K; IF-03 em versão simples): percentual (1–90%) ou valor fixo,
 * com pedido mínimo, validade e limite de usos opcionais. Só sobre o SUBTOTAL dos produtos (a taxa de entrega não
 * tem desconto). Um cupom por pedido. Não acumula com nada (não há outras promoções).
 * PROVISÓRIO: regras de promoção não foram combinadas com a cliente (IF-03 "sugestão não aprovada").
 */
export type TipoCupom = 'PERCENTUAL' | 'VALOR';

export interface CupomRegra {
  codigo: string;
  tipo: TipoCupom;
  /** PERCENTUAL: 1 a 90. VALOR: centavos. */
  valor: number;
  pedidoMinimoCentavos: Centavos;
  /** Datas locais AAAA-MM-DD (inclusive). */
  validoDe: string | null;
  validoAte: string | null;
  limiteUsos: number | null;
  ativo: boolean;
}

export function normalizarCodigoCupom(codigo: string): string {
  return codigo.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Desconto em centavos para este pedido, ou ErroValorInvalido com o motivo para mostrar ao comprador. */
export function aplicarCupom(c: CupomRegra, ctx: { subtotalCentavos: Centavos; hoje: string; usos: number }): Centavos {
  if (!c.ativo) throw new ErroValorInvalido('este cupom não vale mais');
  if (c.validoDe && ctx.hoje < c.validoDe) throw new ErroValorInvalido('este cupom ainda não começou a valer');
  if (c.validoAte && ctx.hoje > c.validoAte) throw new ErroValorInvalido('este cupom venceu');
  if (c.limiteUsos !== null && ctx.usos >= c.limiteUsos) throw new ErroValorInvalido('este cupom já esgotou');
  if (ctx.subtotalCentavos < c.pedidoMinimoCentavos) {
    const reais = (c.pedidoMinimoCentavos / 100).toFixed(2).replace('.', ',');
    throw new ErroValorInvalido(`este cupom pede um pedido mínimo de R$ ${reais}`);
  }
  const desconto = c.tipo === 'PERCENTUAL' ? Math.floor((ctx.subtotalCentavos * c.valor) / 100) : c.valor;
  return Math.max(0, Math.min(desconto, ctx.subtotalCentavos));
}

const DATA = /^\d{4}-\d{2}-\d{2}$/;

export function validarNovoCupom(c: CupomRegra): CupomRegra {
  const codigo = normalizarCodigoCupom(c.codigo);
  if (codigo.length < 3 || codigo.length > 20) throw new ErroValorInvalido('código do cupom: 3 a 20 letras ou números');
  if (c.tipo !== 'PERCENTUAL' && c.tipo !== 'VALOR') throw new ErroValorInvalido('tipo de cupom inválido');
  if (!Number.isInteger(c.valor) || c.valor <= 0) throw new ErroValorInvalido('informe o desconto');
  if (c.tipo === 'PERCENTUAL' && c.valor > 90) throw new ErroValorInvalido('desconto máximo de 90%');
  if (!Number.isInteger(c.pedidoMinimoCentavos) || c.pedidoMinimoCentavos < 0) throw new ErroValorInvalido('pedido mínimo inválido');
  for (const d of [c.validoDe, c.validoAte]) if (d !== null && !DATA.test(d)) throw new ErroValorInvalido('data inválida');
  if (c.validoDe && c.validoAte && c.validoDe > c.validoAte) throw new ErroValorInvalido('a validade termina antes de começar');
  if (c.limiteUsos !== null && (!Number.isInteger(c.limiteUsos) || c.limiteUsos <= 0)) throw new ErroValorInvalido('limite de usos inválido');
  return { ...c, codigo };
}
