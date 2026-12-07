import { ErroValorInvalido, parseQuantidade, type Milesimos } from './dinheiro.ts';

/**
 * Códigos do caixa.
 * - Código curto (PLU) do "livrinho" da cliente: 1 a 99999 (doc 15, pergunta 4; RF-061).
 * - O livrinho impresso traz, ao lado de cada item, um EAN-13 "interno" que o leitor lê:
 *     "29" + código curto com 5 dígitos + "00000" + dígito verificador
 *   (prefixo 2x é reservado a uso interno da loja pelo padrão GS1).
 * - Produtos industrializados usam o EAN-8/EAN-13 de fábrica.
 */

export const CODIGO_CURTO_MAX = 99_999;
const PREFIXO_LIVRINHO = '29';

export function digitoVerificadorEan(semDigito: string): number {
  if (!/^\d+$/.test(semDigito) || (semDigito.length !== 12 && semDigito.length !== 7)) {
    throw new ErroValorInvalido('EAN sem dígito deve ter 7 ou 12 dígitos');
  }
  let soma = 0;
  // Da direita para a esquerda: pesos 3,1,3,1...
  for (let i = 0; i < semDigito.length; i++) {
    const digito = Number(semDigito[semDigito.length - 1 - i]);
    soma += digito * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (soma % 10)) % 10;
}

export function eanValido(codigo: string): boolean {
  if (!/^\d{8}$|^\d{13}$/.test(codigo)) return false;
  return digitoVerificadorEan(codigo.slice(0, -1)) === Number(codigo.at(-1));
}

export function validarCodigoCurto(codigo: number): void {
  if (!Number.isInteger(codigo) || codigo < 1 || codigo > CODIGO_CURTO_MAX) {
    throw new ErroValorInvalido(`código curto deve estar entre 1 e ${CODIGO_CURTO_MAX}`);
  }
}

/** EAN-13 impresso no livrinho para o código curto. */
export function eanDoLivrinho(codigoCurto: number): string {
  validarCodigoCurto(codigoCurto);
  const base = `${PREFIXO_LIVRINHO}${String(codigoCurto).padStart(5, '0')}00000`;
  return base + digitoVerificadorEan(base);
}

/** Se o EAN for do livrinho, devolve o código curto; senão, null. */
export function codigoCurtoDoEan(ean: string): number | null {
  if (ean.length !== 13 || !eanValido(ean)) return null;
  if (!ean.startsWith(PREFIXO_LIVRINHO) || ean.slice(7, 12) !== '00000') return null;
  const codigo = Number(ean.slice(2, 7));
  return codigo >= 1 ? codigo : null;
}

export type EntradaCaixa =
  | { tipo: 'CODIGO_CURTO'; codigo: number; quantidade: Milesimos | null }
  | { tipo: 'EAN'; codigo: string; quantidade: Milesimos | null }
  | { tipo: 'BUSCA'; termo: string }
  | { tipo: 'INVALIDA'; motivo: string };

/**
 * Interpreta o que foi digitado ou lido no campo do caixa.
 *   "12"           → código curto 12
 *   "3*12" / "3x12" → 3 unidades do código 12
 *   "1,5*7"        → 1,5 (kg) do código 7
 *   "2900012000006" (livrinho) → código curto 12
 *   "7891234567895" → EAN de fábrica
 *   "morango"      → busca por nome
 */
export function interpretarEntradaCaixa(textoBruto: string): EntradaCaixa {
  const texto = textoBruto.trim();
  if (texto === '') return { tipo: 'INVALIDA', motivo: 'vazio' };

  let quantidade: Milesimos | null = null;
  let codigo = texto;
  const multiplicador = /^(\d+(?:[.,]\d{1,3})?)\s*[*xX]\s*(\S+)$/.exec(texto);
  if (multiplicador) {
    try {
      quantidade = parseQuantidade(multiplicador[1]!);
    } catch {
      return { tipo: 'INVALIDA', motivo: 'quantidade inválida' };
    }
    if (quantidade <= 0) return { tipo: 'INVALIDA', motivo: 'quantidade deve ser maior que zero' };
    codigo = multiplicador[2]!;
  }

  if (/^\d+$/.test(codigo)) {
    if (codigo.length <= 5) {
      const n = Number(codigo);
      if (n < 1) return { tipo: 'INVALIDA', motivo: 'código 0 não existe' };
      return { tipo: 'CODIGO_CURTO', codigo: n, quantidade };
    }
    if (codigo.length === 8 || codigo.length === 13) {
      if (!eanValido(codigo)) return { tipo: 'INVALIDA', motivo: 'código de barras com dígito verificador inválido' };
      const curto = codigoCurtoDoEan(codigo);
      if (curto !== null) return { tipo: 'CODIGO_CURTO', codigo: curto, quantidade };
      return { tipo: 'EAN', codigo, quantidade };
    }
    return { tipo: 'INVALIDA', motivo: 'código numérico com tamanho desconhecido' };
  }

  if (quantidade !== null) return { tipo: 'INVALIDA', motivo: 'use quantidade*código' };
  return { tipo: 'BUSCA', termo: texto };
}
