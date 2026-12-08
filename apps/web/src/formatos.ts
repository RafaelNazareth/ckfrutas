/**
 * Formatação para a tela (pt-BR, fuso da loja). Reaproveita o @frutas/dominio sempre que possível.
 * Dinheiro: centavos inteiros. Quantidade: milésimos inteiros (1 kg = 1000, 1 un = 1000).
 */
import {
  descreverQuantidade,
  ehUnidade,
  formatarDataBR,
  formatarQuantidade as formatarMilesimos,
  formatarReais,
  FUSO_LOJA,
  dataLocal,
  parseQuantidade,
  parseReais,
  UNIDADES,
  type DataLocal,
  type Unidade,
} from '@frutas/dominio';

/** 123456 → "R$ 1.234,56" */
export function formatarDinheiro(centavos: number | null | undefined): string {
  if (centavos === null || centavos === undefined || !Number.isFinite(centavos)) return '—';
  return formatarReais(Math.round(centavos));
}

/** 1250 → "12,50" (para preencher campo de edição, sem "R$"). */
export function centavosParaTexto(centavos: number | null | undefined): string {
  if (centavos === null || centavos === undefined) return '';
  const negativo = centavos < 0;
  const abs = Math.abs(Math.round(centavos));
  const inteiro = Math.trunc(abs / 100).toLocaleString('pt-BR');
  return `${negativo ? '-' : ''}${inteiro},${String(abs % 100).padStart(2, '0')}`;
}

/** "12,50" / "12.50" / "R$ 1.234,56" → centavos; vazio ou inválido → null. */
export function textoParaCentavos(texto: string): number | null {
  if (!texto.trim()) return null;
  try {
    return parseReais(texto);
  } catch {
    return null;
  }
}

/**
 * Quantidade com unidade: (1350, 'KG') → "1,350 kg"; (3000, 'UN') → "3 un".
 * Sem unidade conhecida: "1,350".
 */
export function formatarQuantidade(milesimos: number | null | undefined, unidade?: string): string {
  if (milesimos === null || milesimos === undefined || !Number.isFinite(milesimos)) return '—';
  if (unidade && ehUnidade(unidade)) return descreverQuantidade(unidade, milesimos);
  return formatarMilesimos(milesimos);
}

/** Texto do campo → milésimos. kg aceita até 3 casas ("1,35"); demais unidades só inteiro. Inválido → null. */
export function textoParaMilesimos(texto: string, unidade: Unidade = 'KG'): number | null {
  if (!texto.trim()) return null;
  try {
    const q = parseQuantidade(texto);
    if (!UNIDADES[unidade].fracionavel && q % 1000 !== 0) return null;
    return q;
  } catch {
    return null;
  }
}

/** 1350 → "1,35" (kg) / 3000 → "3" (un). Para preencher campo de edição. */
export function milesimosParaTexto(milesimos: number | null | undefined, unidade: Unidade = 'KG'): string {
  if (milesimos === null || milesimos === undefined) return '';
  if (!UNIDADES[unidade].fracionavel) return String(Math.trunc(milesimos / 1000));
  return formatarMilesimos(milesimos).replace(/0+$/, '').replace(/,$/, '');
}

const formatadorDataHora = new Intl.DateTimeFormat('pt-BR', {
  timeZone: FUSO_LOJA,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const formatadorHora = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO_LOJA, hour: '2-digit', minute: '2-digit' });

/** Instante ISO ("2026-11-05T17:30:00Z") ou data local ("2026-11-05") → "05/11/2026" no fuso da loja. */
export function formatarData(valor: string | Date | null | undefined): string {
  if (!valor) return '—';
  try {
    if (typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor)) return formatarDataBR(valor);
    return formatarDataBR(dataLocal(valor));
  } catch {
    return '—';
  }
}

/** Instante ISO → "05/11/2026 14:30" no fuso da loja. */
export function formatarDataHora(valor: string | Date | null | undefined): string {
  if (!valor) return '—';
  const d = typeof valor === 'string' ? new Date(valor) : valor;
  if (Number.isNaN(d.getTime())) return '—';
  return formatadorDataHora.format(d).replace(',', '');
}

/** Instante ISO → "14:30" no fuso da loja. */
export function formatarHora(valor: string | Date): string {
  const d = typeof valor === 'string' ? new Date(valor) : valor;
  return Number.isNaN(d.getTime()) ? '—' : formatadorHora.format(d);
}

/** Data de hoje na loja ("AAAA-MM-DD"), útil para `<input type="date">` e para a query `?data=`. */
export function hojeNaLoja(): DataLocal {
  return dataLocal(new Date());
}

/** "Bom dia" / "Boa tarde" / "Boa noite" pelo relógio da loja. */
export function saudacao(agora: Date = new Date()): string {
  const hora = Number(new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO_LOJA, hour: '2-digit', hourCycle: 'h23' }).format(agora));
  if (hora < 12) return 'Bom dia';
  if (hora < 18) return 'Boa tarde';
  return 'Boa noite';
}

const formatadorExtenso = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO_LOJA, weekday: 'long', day: 'numeric', month: 'long' });

/** "Quarta-feira, 4 de novembro" no fuso da loja (barra do topo). */
export function dataPorExtenso(agora: Date = new Date()): string {
  const texto = formatadorExtenso.format(agora);
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/**
 * Iniciais para avatar (sempre até 2 letras): "Maria da Silva" → "MS"; "Ketlyn" → "KE"; vazio → "?".
 * Use esta função em todo avatar para o desenho ficar igual em todas as telas.
 */
export function iniciais(nome: string): string {
  // Só letras e números contam: "Bruna (caixa)" vira BC, não "B(".
  const partes = nome
    .trim()
    .split(/\s+/)
    .map((p) => p.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);
  if (partes.length === 0) return '?';
  const primeira = partes[0]!;
  const letras = partes.length > 1 ? primeira.charAt(0) + partes[partes.length - 1]!.charAt(0) : primeira.slice(0, 2);
  return letras.toUpperCase();
}
