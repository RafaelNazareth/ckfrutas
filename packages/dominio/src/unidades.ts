import { ErroValorInvalido, formatarQuantidade, type Milesimos } from './dinheiro.ts';

/**
 * Unidades de venda informadas pela cliente em 05/11/2026 (doc 15, pergunta 2).
 * Lista final pendente (Q-002). Adicionar aqui é seguro: o banco guarda o código como texto.
 */
export const UNIDADES = {
  UN: { rotulo: 'unidade', abreviacao: 'un', fracionavel: false },
  KG: { rotulo: 'quilo', abreviacao: 'kg', fracionavel: true },
  BANDEJA: { rotulo: 'bandeja', abreviacao: 'bdj', fracionavel: false },
  CAIXA: { rotulo: 'caixa', abreviacao: 'cx', fracionavel: false },
  COPO: { rotulo: 'copo', abreviacao: 'copo', fracionavel: false },
  GARRAFA: { rotulo: 'garrafa', abreviacao: 'gf', fracionavel: false },
  DUZIA: { rotulo: 'dúzia', abreviacao: 'dz', fracionavel: false },
} as const;

export type Unidade = keyof typeof UNIDADES;

export function ehUnidade(valor: string): valor is Unidade {
  return Object.hasOwn(UNIDADES, valor);
}

/** Valida a quantidade de um item conforme a unidade (RF-004): kg aceita gramas; demais, só inteiros. */
export function validarQuantidade(unidade: Unidade, quantidade: Milesimos): void {
  if (!Number.isSafeInteger(quantidade) || quantidade <= 0) {
    throw new ErroValorInvalido('a quantidade deve ser maior que zero');
  }
  if (!UNIDADES[unidade].fracionavel && quantidade % 1000 !== 0) {
    throw new ErroValorInvalido(
      `"${UNIDADES[unidade].rotulo}" só aceita quantidade inteira (recebido ${formatarQuantidade(quantidade)})`,
    );
  }
}

export function descreverQuantidade(unidade: Unidade, quantidade: Milesimos): string {
  const u = UNIDADES[unidade];
  return u.fracionavel
    ? `${formatarQuantidade(quantidade)} ${u.abreviacao}`
    : `${formatarQuantidade(quantidade, 0)} ${u.abreviacao}`;
}
