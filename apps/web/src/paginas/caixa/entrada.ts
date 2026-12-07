/**
 * O que fazer com o texto digitado/lido no campo de código do caixa.
 * A interpretação do texto é do domínio (`interpretarEntradaCaixa`: código curto, "3*12", EAN do livrinho "29…",
 * EAN de fábrica, busca por nome); aqui só se procura o produto no catálogo guardado.
 */
import { interpretarEntradaCaixa, parseQuantidade, ErroValorInvalido } from '@frutas/dominio';
import { pareceCodigoDeBarras } from './leitor.ts';
import type { ProdutoCaixa } from './tipos.ts';

export interface IndiceCatalogo {
  porCodigoCurto: Map<number, ProdutoCaixa>;
  porEan: Map<string, ProdutoCaixa>;
  produtos: ProdutoCaixa[];
}

export function indexarCatalogo(produtos: readonly ProdutoCaixa[]): IndiceCatalogo {
  const porCodigoCurto = new Map<number, ProdutoCaixa>();
  const porEan = new Map<string, ProdutoCaixa>();
  for (const p of produtos) {
    porCodigoCurto.set(p.codigoCurto, p);
    for (const c of p.codigosBarras) porEan.set(c, p);
  }
  return { porCodigoCurto, porEan, produtos: [...produtos] };
}

export type ResultadoEntrada =
  /** `quantidade` null = o caixa precisa perguntar (peso de produto por kg). */
  | { tipo: 'PRODUTO'; produto: ProdutoCaixa; quantidadeMilesimos: number | null; codigoLido: string }
  | { tipo: 'BUSCA'; termo: string; resultados: ProdutoCaixa[] }
  | { tipo: 'ERRO'; mensagem: string };

const MAX_RESULTADOS_BUSCA = 8;

/** Minúsculas e sem acento, para "maca" achar "Maçã". */
export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim();
}

export function buscarPorNome(indice: IndiceCatalogo, termo: string): ProdutoCaixa[] {
  const palavras = normalizar(termo).split(/\s+/).filter(Boolean);
  if (palavras.length === 0) return [];
  const achados = indice.produtos.filter((p) => {
    const nome = normalizar(p.nome);
    return palavras.every((w) => nome.includes(w));
  });
  // Quem começa com o termo vem primeiro; depois ordem alfabética.
  const inicio = palavras[0]!;
  achados.sort((a, b) => {
    const ia = normalizar(a.nome).startsWith(inicio) ? 0 : 1;
    const ib = normalizar(b.nome).startsWith(inicio) ? 0 : 1;
    return ia - ib || a.nome.localeCompare(b.nome, 'pt-BR');
  });
  return achados.slice(0, MAX_RESULTADOS_BUSCA);
}

export function resolverEntrada(indice: IndiceCatalogo, texto: string): ResultadoEntrada {
  const e = interpretarEntradaCaixa(texto);
  const codigoLido = texto.trim();
  switch (e.tipo) {
    case 'INVALIDA':
      return { tipo: 'ERRO', mensagem: e.motivo === 'vazio' ? 'Digite o código' : primeiraMaiuscula(e.motivo) };
    case 'BUSCA':
      return { tipo: 'BUSCA', termo: e.termo, resultados: buscarPorNome(indice, e.termo) };
    case 'CODIGO_CURTO': {
      const produto = indice.porCodigoCurto.get(e.codigo);
      if (!produto) return { tipo: 'ERRO', mensagem: `Código ${e.codigo} não cadastrado` };
      return comQuantidade(produto, e.quantidade, codigoLido);
    }
    case 'EAN': {
      const produto = indice.porEan.get(e.codigo);
      if (!produto) return { tipo: 'ERRO', mensagem: `Código de barras ${e.codigo} não cadastrado` };
      return comQuantidade(produto, e.quantidade, codigoLido);
    }
  }
}

function comQuantidade(produto: ProdutoCaixa, quantidade: number | null, codigoLido: string): ResultadoEntrada {
  if (quantidade === null) {
    // Por unidade sem multiplicador = 1; por kg = perguntar o peso.
    return { tipo: 'PRODUTO', produto, quantidadeMilesimos: produto.fracionavel ? null : 1000, codigoLido };
  }
  if (!produto.fracionavel && quantidade % 1000 !== 0) {
    return { tipo: 'ERRO', mensagem: `${produto.nome} é vendido por unidade: use quantidade inteira` };
  }
  return { tipo: 'PRODUTO', produto, quantidadeMilesimos: quantidade, codigoLido };
}

/**
 * Peso digitado em kg ("1,350", "0,5", "2") → milésimos. Também aceita gramas inteiras com "g" ("350g").
 * Devolve null se inválido ou zero.
 */
export function pesoDigitadoParaMilesimos(texto: string): number | null {
  const t = texto.trim().toLowerCase().replace(/\s/g, '');
  if (!t) return null;
  // Código de barras lido no campo de peso (leitor, doc 26): nunca vira peso.
  if (pareceCodigoDeBarras(t)) return null;
  const gramas = /^(\d{1,6})g$/.exec(t);
  if (gramas) {
    const g = Number(gramas[1]);
    return g > 0 ? g : null;
  }
  try {
    const q = parseQuantidade(t.replace(/kg$/, ''));
    return q > 0 ? q : null;
  } catch (e) {
    if (e instanceof ErroValorInvalido) return null;
    throw e;
  }
}

function primeiraMaiuscula(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}
