import { formatarReais } from '@frutas/dominio';

/** Cupom como GET /api/cupons devolve (doc 32 item K). */
export interface Cupom {
  id: string;
  codigo: string;
  descricao: string | null;
  tipo: 'PERCENTUAL' | 'VALOR';
  valor: number;
  pedidoMinimoCentavos: number;
  validoDe: string | null;
  validoAte: string | null;
  limiteUsos: number | null;
  ativo: boolean;
  usos: number;
  descontoDadoCentavos: number;
}

const br = (d: string) => d.split('-').reverse().join('/');

/** Resumo em uma linha: "10% · pedidos a partir de R$ 20,00 · até 31/12/2026 · 3 de 50 usos". */
export function resumoCupom(c: Cupom): string {
  const partes = [c.tipo === 'PERCENTUAL' ? `${c.valor}% de desconto` : `${formatarReais(c.valor)} de desconto`];
  if (c.pedidoMinimoCentavos > 0) partes.push(`pedidos a partir de ${formatarReais(c.pedidoMinimoCentavos)}`);
  if (c.validoDe && c.validoAte) partes.push(`de ${br(c.validoDe)} até ${br(c.validoAte)}`);
  else if (c.validoAte) partes.push(`até ${br(c.validoAte)}`);
  else if (c.validoDe) partes.push(`a partir de ${br(c.validoDe)}`);
  partes.push(c.limiteUsos ? `${c.usos} de ${c.limiteUsos} usos` : `${c.usos} ${c.usos === 1 ? 'uso' : 'usos'}`);
  return partes.join(' · ');
}
