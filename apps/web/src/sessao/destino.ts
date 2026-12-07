import type { Perfil } from '@frutas/dominio';

/** Estado que o <ExigirLogin> passa para /login quando a sessão vence (401) ou ao abrir um link sem estar logado. */
export interface EstadoLogin {
  /** Caminho + query da tela de antes. */
  de?: string;
  /** Quem estava logado quando a sessão venceu (se conhecido). */
  usuarioId?: string | null;
}

/**
 * Para onde ir depois de entrar. Volta para a tela de antes só se for o mesmo usuário (ou se não havia
 * ninguém logado antes, ex.: link aberto direto). Depois de "Sair" não há estado → painel.
 */
export function destinoAposLogin(estado: EstadoLogin | null | undefined, usuarioId: string): string {
  const de = estado?.de;
  if (!de || !de.startsWith('/') || de.startsWith('//') || de.startsWith('/login')) return '/';
  if (estado?.usuarioId && estado.usuarioId !== usuarioId) return '/';
  return de;
}

/** Perfis que trabalham no balcão: entram direto no caixa (doc 18 §18.2, "frente de caixa separada"). */
const PERFIS_DO_CAIXA: readonly Perfil[] = ['OPERADOR'];

/** Tela inicial ("/") de cada perfil: OPERADOR vai direto ao caixa; ADMIN e CONSULTA ficam no painel. */
export function paginaInicial(perfil: Perfil): '/' | '/caixa' {
  return PERFIS_DO_CAIXA.includes(perfil) ? '/caixa' : '/';
}

/**
 * Para onde o botão "Retaguarda" do caixa leva. Quem cai no caixa ao entrar não tem o painel (o "/" volta ao
 * caixa), então vai para as vendas do dia; os demais, para o painel.
 */
export function entradaDaRetaguarda(perfil: Perfil): string {
  return paginaInicial(perfil) === '/caixa' ? '/vendas' : '/';
}
