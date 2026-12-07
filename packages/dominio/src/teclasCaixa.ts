/**
 * "Teclas rápidas" do caixa: produtos (frutas soltas, sem código de barras) que aparecem como botões
 * com ícone, agrupados pela categoria. Ver doc 18 (pesquisa do caixa e balança).
 * Produto: `botaoCaixa` (padrão false) e `icone` (emoji curto ou null = o caixa mostra as iniciais).
 */

/** Tamanho máximo do ícone (em unidades de texto JS; cobre emoji com seletor de variação, como 🌶️). */
export const ICONE_CAIXA_MAX = 8;

export function iconeCaixaValido(icone: string): boolean {
  const s = icone.trim();
  return s.length >= 1 && s.length <= ICONE_CAIXA_MAX && s === icone;
}

/** Sugestões para escolher no cadastro do produto (frutas, verduras e afins). */
export const ICONES_CAIXA: readonly string[] = [
  '🍌', '🍎', '🍏', '🍐', '🍊', '🍋', '🍉', '🍇', '🍓', '🫐', '🍈', '🍒', '🍑', '🥭', '🍍', '🥥', '🥝',
  '🍅', '🍆', '🥑', '🥦', '🥬', '🥒', '🌶️', '🫑', '🌽', '🥕', '🧄', '🧅', '🥔', '🍠', '🫚', '🌿', '🥚',
];

const PALAVRAS_VAZIAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'com']);

/** Texto do botão quando o produto não tem ícone: "Banana prata" → "BP", "Melancia" → "ME". */
export function iniciaisProduto(nome: string): string {
  const palavras = nome
    .replace(/\([^)]*\)/g, ' ')
    .split(/\s+/)
    .filter((p) => p && /^\p{L}/u.test(p) && !PALAVRAS_VAZIAS.has(p.toLowerCase()));
  if (palavras.length === 0) return '?';
  if (palavras.length === 1) return [...palavras[0]!].slice(0, 2).join('').toUpperCase();
  return (palavras[0]![0]! + palavras[1]![0]!).toUpperCase();
}
