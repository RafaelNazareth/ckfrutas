import { formatarReais, UNIDADES, type Unidade } from '@frutas/dominio';

export const dinheiro = (centavos: number) => formatarReais(centavos);
/** "/kg", "/un", "/bandeja": abreviação só onde ela é óbvia para o comprador. */
export const porUnidade = (u: Unidade) => `/${u === 'KG' || u === 'UN' ? UNIDADES[u].abreviacao : UNIDADES[u].rotulo}`;

/** "R$ 6,99" separado em partes, para o preço em destaque (estilo plaquinha de feira). */
export function partesPreco(centavos: number): { inteiro: string; centavos: string } {
  const [inteiro, cent] = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(centavos / 100).split(',');
  return { inteiro: inteiro!, centavos: cent ?? '00' };
}

/** "o quilo", "a bandeja"… embaixo do preço. */
const ROTULO_PRECO: Record<Unidade, string> = {
  UN: 'a unidade',
  KG: 'o quilo',
  BANDEJA: 'a bandeja',
  CAIXA: 'a caixa',
  COPO: 'o copo',
  GARRAFA: 'a garrafa',
  DUZIA: 'a dúzia',
};
export const precoDe = (u: Unidade) => ROTULO_PRECO[u];

export function iniciais(nome: string): string {
  return nome
    .split(/\s+/)
    .filter((p) => p.length > 2 || /^[A-ZÀ-Ú]/.test(p))
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}
export function dataHora(iso: string): string {
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(iso));
}
export function hora(iso: string): string {
  return new Intl.DateTimeFormat('pt-BR', { timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(iso));
}
