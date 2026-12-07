/**
 * Teclado do painel de pagamento (F2 do caixa), sem React para dar para testar.
 *
 * Regra principal: dígito, vírgula e ponto digitados no campo de valor SEMPRE vão para o valor.
 * Os atalhos usam o que não serve para valor: letras (forma de pagamento) e ↑ ↓ (maquininha/conta).
 */
import { pareceCodigoDeBarras } from './leitor.ts';
import type { ContaRecebimento, FormaPagamento } from '@frutas/dominio';
import { centavosParaTexto } from '../../formatos.ts';

/** Tecla de cada forma (digitada no campo de valor, onde letra não serve para nada). */
export const TECLA_FORMA: Record<string, FormaPagamento> = { d: 'DINHEIRO', p: 'PIX', b: 'CARTAO_DEBITO', c: 'CARTAO_CREDITO', f: 'FIADO' };

export interface Tecla {
  key: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
}

export type AcaoTeclaValor =
  | { tipo: 'FORMA'; forma: FormaPagamento }
  | { tipo: 'FIADO_INDISPONIVEL' }
  | { tipo: 'CONTA'; passo: 1 | -1 }
  | { tipo: 'ENTER' }
  | { tipo: 'CONCLUIR' }
  /** Deixa o navegador tratar (digitar no campo). */
  | { tipo: 'NADA' };

/** O que fazer com uma tecla apertada no campo de valor. */
export function teclaNoCampoValor(t: Tecla, ctx: { fiadoDisponivel: boolean; mostraContas: boolean }): AcaoTeclaValor {
  if (t.ctrlKey || t.altKey || t.metaKey) return { tipo: 'NADA' };
  const forma = TECLA_FORMA[t.key.toLowerCase()];
  if (forma) {
    if (forma === 'FIADO' && !ctx.fiadoDisponivel) return { tipo: 'FIADO_INDISPONIVEL' };
    return { tipo: 'FORMA', forma };
  }
  if (t.key === 'Enter') return { tipo: 'ENTER' };
  if (t.key === 'F2') return { tipo: 'CONCLUIR' };
  if (ctx.mostraContas && (t.key === 'ArrowDown' || t.key === 'ArrowUp')) return { tipo: 'CONTA', passo: t.key === 'ArrowDown' ? 1 : -1 };
  return { tipo: 'NADA' };
}

export type AcaoEnter =
  /** Campo vazio: só preenche o que falta (o operador confere e aperta Enter de novo). */
  | { tipo: 'PREENCHER'; texto: string }
  | { tipo: 'LANCAR' }
  | { tipo: 'CONCLUIR' }
  /** O leitor disparou com o foco no campo de valor: não é dinheiro (doc 26). */
  | { tipo: 'CODIGO_LIDO' };

/** Enter no campo de valor. Nunca conclui a venda com o campo vazio. */
export function acaoDoEnter(valorTexto: string, faltaCentavos: number): AcaoEnter {
  if (faltaCentavos <= 0) return { tipo: 'CONCLUIR' };
  if (valorTexto.trim() === '') return { tipo: 'PREENCHER', texto: centavosParaTexto(faltaCentavos) };
  if (pareceCodigoDeBarras(valorTexto)) return { tipo: 'CODIGO_LIDO' };
  return { tipo: 'LANCAR' };
}

/**
 * Próxima maquininha/conta com ↑ ↓ (dá a volta). `opcional` (Pix) inclui "nenhuma" (null) na roda.
 */
export function proximaConta(
  contas: readonly ContaRecebimento[],
  atual: ContaRecebimento | null,
  passo: 1 | -1,
  opcional: boolean,
): ContaRecebimento | null {
  const roda: (ContaRecebimento | null)[] = opcional ? [null, ...contas] : [...contas];
  if (roda.length === 0) return null;
  const i = roda.indexOf(atual);
  if (i < 0) return passo === 1 ? roda[0]! : roda[roda.length - 1]!;
  return roda[(i + passo + roda.length) % roda.length]!;
}

/** Notas comuns para o atalho do dinheiro. */
export const NOTAS_CENTAVOS = [1000, 2000, 5000, 10000] as const;

/**
 * Atalhos de nota no pagamento em dinheiro: as notas (R$ 10, 20, 50, 100) que pagam o que falta sozinhas,
 * mais o arredondamento para cima em R$ 10 e R$ 50 (ex.: falta R$ 27,61 → 30, 50, 100). O valor exato tem botão
 * próprio, então não entra aqui. No máximo 4, do menor para o maior.
 */
export function notasSugeridas(faltaCentavos: number): number[] {
  if (faltaCentavos <= 0) return [];
  const acima = (passo: number) => Math.ceil(faltaCentavos / passo) * passo;
  const candidatos = new Set<number>([...NOTAS_CENTAVOS, acima(1000), acima(5000), acima(10000)]);
  return [...candidatos]
    .filter((v) => v > faltaCentavos)
    .sort((a, b) => a - b)
    .slice(0, 4);
}
