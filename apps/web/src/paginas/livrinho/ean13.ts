/**
 * Gerador de EAN-13 (sem biblioteca). Usado no livrinho de códigos: o leitor do caixa aponta para a folha.
 * O dígito verificador vem do @frutas/dominio (mesma conta que a API usa para reconhecer o código).
 *
 * Estrutura (95 módulos): guarda 101 · 6 dígitos (L/G conforme o 1º dígito) · centro 01010 · 6 dígitos (R) · guarda 101.
 */
import { digitoVerificadorEan, eanValido } from '@frutas/dominio';

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'] as const;
/** G = R espelhado; R = L invertido. */
const R = L.map((p) => p.replace(/./g, (b) => (b === '1' ? '0' : '1')));
const G = R.map((p) => [...p].reverse().join(''));
/** O 1º dígito não vira barra: ele escolhe o padrão L/G dos 6 dígitos da esquerda. */
const PARIDADE = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'] as const;

/** Zona de silêncio (espaço branco) mínima da norma, em módulos. Sem ela o leitor não acha o começo. */
export const ZONA_SILENCIO_ESQUERDA = 11;
export const ZONA_SILENCIO_DIREITA = 7;

/** "789100031550" → "7891000315507". */
export function completarEan13(semDigito: string): string {
  if (!/^\d{12}$/.test(semDigito)) throw new Error('EAN-13 sem dígito deve ter 12 números');
  return semDigito + digitoVerificadorEan(semDigito);
}

/** Sequência de 95 módulos ("1" = barra preta). Recusa código inválido em vez de desenhar algo que não lê. */
export function modulosEan13(ean: string): string {
  if (!/^\d{13}$/.test(ean)) throw new Error('EAN-13 deve ter 13 números');
  if (!eanValido(ean)) throw new Error('EAN-13 com dígito verificador errado');
  const d = [...ean].map(Number);
  const paridade = PARIDADE[d[0]!]!;
  let m = '101';
  for (let i = 0; i < 6; i++) m += (paridade[i] === 'L' ? L : G)[d[i + 1]!];
  m += '01010';
  for (let i = 7; i < 13; i++) m += R[d[i]!];
  return m + '101';
}

export interface Barra {
  /** Posição em módulos, já contando a zona de silêncio da esquerda. */
  x: number;
  largura: number;
  /** Barras de guarda (início, centro, fim) descem um pouco mais, como no padrão impresso. */
  guarda: boolean;
}

const POSICOES_GUARDA = new Set([0, 2, 46, 48, 92, 94]);

/** Barras pretas contíguas (um retângulo por barra), prontas para virar SVG. */
export function barrasEan13(ean: string): { barras: Barra[]; larguraTotal: number } {
  const m = modulosEan13(ean);
  const barras: Barra[] = [];
  let i = 0;
  while (i < m.length) {
    if (m[i] !== '1') {
      i++;
      continue;
    }
    const inicio = i;
    while (m[i] === '1') i++;
    barras.push({ x: ZONA_SILENCIO_ESQUERDA + inicio, largura: i - inicio, guarda: POSICOES_GUARDA.has(inicio) });
  }
  return { barras, larguraTotal: ZONA_SILENCIO_ESQUERDA + m.length + ZONA_SILENCIO_DIREITA };
}
