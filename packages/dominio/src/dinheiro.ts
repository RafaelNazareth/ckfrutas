/**
 * Dinheiro sempre em CENTAVOS inteiros (doc 10 §10.1).
 * Quantidade sempre em MILÉSIMOS inteiros (1 kg = 1000; 1 unidade = 1000), para evitar ponto flutuante.
 */

export type Centavos = number;
export type Milesimos = number;

export class ErroValorInvalido extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroValorInvalido';
  }
}

function exigirInteiro(valor: number, nome: string): void {
  if (!Number.isSafeInteger(valor)) {
    throw new ErroValorInvalido(`${nome} deve ser inteiro (recebido: ${valor})`);
  }
}

/**
 * Total de uma linha = preço unitário × quantidade, arredondado ao centavo.
 * Arredondamento: metade para cima (ex.: 1,350 kg × R$ 7,99 = 10,7865 → R$ 10,79).
 * RN-VEN-05 ainda não foi confirmada pela cliente; a regra fica centralizada aqui.
 */
export function totalLinha(precoUnitario: Centavos, quantidade: Milesimos): Centavos {
  exigirInteiro(precoUnitario, 'precoUnitario');
  exigirInteiro(quantidade, 'quantidade');
  if (precoUnitario < 0 || quantidade < 0) {
    throw new ErroValorInvalido('preço e quantidade não podem ser negativos');
  }
  const produto = precoUnitario * quantidade + 500;
  if (!Number.isSafeInteger(produto)) {
    throw new ErroValorInvalido('preço × quantidade grande demais para calcular com exatidão');
  }
  return Math.floor(produto / 1000);
}

/** Converte texto digitado ("12,50", "12.50", "R$ 1.234,56", "7") em centavos. */
export function parseReais(texto: string): Centavos {
  const limpo = texto.replace(/R\$/i, '').replace(/\s/g, '');
  let normalizado: string;
  if (/^\d{1,3}(\.\d{3})*,\d{1,2}$|^\d+,\d{1,2}$/.test(limpo)) {
    // pt-BR com vírgula decimal: "1.234,56", "12,5"
    normalizado = limpo.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(limpo)) {
    // só separador de milhar: "1.000" = mil reais (ponto + 3 dígitos nunca é centavo)
    normalizado = limpo.replace(/\./g, '');
  } else if (/^\d+(\.\d{1,2})?$/.test(limpo)) {
    // inteiro ou ponto decimal com até 2 casas: "7", "12.50"
    normalizado = limpo;
  } else {
    throw new ErroValorInvalido(`valor inválido: "${texto}"`);
  }
  const [inteiro = '0', fracao = ''] = normalizado.split('.');
  return Number(inteiro) * 100 + Number((fracao + '00').slice(0, 2));
}

const formatadorBRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export function formatarReais(valor: Centavos): string {
  exigirInteiro(valor, 'valor');
  return formatadorBRL.format(valor / 100).replace(/ /g, ' ');
}

/** Converte "1,350" / "1.350" / "2" em milésimos (1350 / 1350 / 2000). Máximo 3 casas decimais. */
export function parseQuantidade(texto: string): Milesimos {
  const limpo = texto.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,3})?$/.test(limpo)) {
    throw new ErroValorInvalido(`quantidade inválida: "${texto}"`);
  }
  const [inteiro = '0', fracao = ''] = limpo.split('.');
  return Number(inteiro) * 1000 + Number((fracao + '000').slice(0, 3));
}

export function formatarQuantidade(quantidade: Milesimos, casas: 0 | 3 = 3): string {
  exigirInteiro(quantidade, 'quantidade');
  if (casas === 0) return String(Math.trunc(quantidade / 1000));
  const inteiro = Math.trunc(quantidade / 1000);
  const fracao = String(Math.abs(quantidade % 1000)).padStart(3, '0');
  return `${quantidade < 0 && inteiro === 0 ? '-' : ''}${inteiro},${fracao}`;
}

export function somar(valores: readonly Centavos[]): Centavos {
  return valores.reduce((acc, v) => acc + v, 0);
}
