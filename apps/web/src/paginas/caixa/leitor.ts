/**
 * Leitor de código de barras da loja: **Elgin EL250 2D USB** (doc 26). De fábrica funciona como TECLADO (HID USB):
 * "digita" o código e manda um terminador. O manual (§11) deixa o terminador ser Enter, Tab, Seta para baixo ou
 * Nenhum, e o modo pode ser manual (gatilho), contínuo ou sensor de presença (no pedestal).
 *
 * O caixa aceita todos esses jeitos:
 *  - Enter: envia (como sempre);
 *  - Tab: tratado como Enter no campo de código (não pula o foco para outro botão);
 *  - Nenhum: uma rajada de 8+ dígitos rápidos seguida de silêncio conta como leitura terminada;
 *  - foco fora do campo (operador clicou num botão): as teclas do leitor voltam para o campo de código;
 *  - código lido no lugar errado (campo de peso, quantidade ou dinheiro) é recusado, nunca vira número gigante.
 * Lógica pura (sem React, sem relógio): o caixa passa os instantes.
 */

/** EAN-8, UPC-A (12), EAN-13 e DUN-14: 8 a 14 dígitos sem vírgula. Ninguém digita peso ou dinheiro assim. */
export function pareceCodigoDeBarras(texto: string): boolean {
  return /^\d{8,14}$/.test(texto.trim());
}

/** Teclas de leitor chegam com poucos ms entre si (folga até 50 ms); quem digita 8+ dígitos leva mais que isso entre teclas. */
const MAX_INTERVALO_LEITOR_MS = 50;
/** Silêncio depois da última tecla para dar a leitura por terminada (sem Enter). */
export const SILENCIO_FIM_LEITURA_MS = 90;
/** Pausa que separa uma digitação da próxima. */
const PAUSA_NOVA_RAJADA_MS = 400;

export interface Rajada {
  /** Teclas seguidas, todas rápidas como as de um leitor. */
  teclas: number;
  inicio: number;
  ultima: number;
  /** Alguma tecla veio devagar (pessoa digitando). */
  lenta: boolean;
}

export const RAJADA_VAZIA: Rajada = { teclas: 0, inicio: 0, ultima: 0, lenta: false };

export function registrarTecla(r: Rajada, agora: number): Rajada {
  if (r.teclas === 0 || agora - r.ultima > PAUSA_NOVA_RAJADA_MS) return { teclas: 1, inicio: agora, ultima: agora, lenta: false };
  return { teclas: r.teclas + 1, inicio: r.inicio, ultima: agora, lenta: r.lenta || agora - r.ultima > MAX_INTERVALO_LEITOR_MS };
}

/** Leitor sem terminador: o texto inteiro chegou numa rajada rápida e já parou de chegar tecla. */
export function fimDeLeituraSemEnter(r: Rajada, texto: string, agora: number): boolean {
  if (!pareceCodigoDeBarras(texto) || r.lenta) return false;
  if (r.teclas < texto.trim().length) return false; // parte foi digitada antes, devagar
  return agora - r.ultima >= SILENCIO_FIM_LEITURA_MS;
}

export interface TeclaSolta {
  tecla: string;
  algumModal: boolean;
  /** A tecla já está indo para um campo de texto/seleção (deixa quieto). */
  alvoEditavel: boolean;
  ctrl: boolean;
  alt: boolean;
  meta: boolean;
}

/** Tecla de 1 caractere com o foco fora de qualquer campo: é o leitor (ou o operador) querendo o campo de código. */
export function teclaVaiParaOCampo(t: TeclaSolta): boolean {
  if (t.algumModal || t.alvoEditavel || t.ctrl || t.alt || t.meta) return false;
  return t.tecla.length === 1 && t.tecla.trim() !== '';
}
