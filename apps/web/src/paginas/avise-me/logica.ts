/**
 * "Avise-me quando chegar" na retaguarda (IF-02). A mensagem e o link wa.me vêm do domínio (@frutas/dominio/aviseMe):
 * nada é enviado sozinho, a pessoa da loja abre o WhatsApp, aperta "enviar" e marca como avisado.
 */
import { linkAvisoChegada } from '@frutas/dominio';

export interface InteressadoAviso {
  id: string;
  nome: string;
  whatsapp: string;
  criadoEm: string;
}

export interface ProdutoComInteressados {
  produtoId: string;
  nome: string;
  fotoUrl: string | null;
  voltou: boolean;
  interessados: InteressadoAviso[];
}

export interface ListaAviseMe {
  produtos: ProdutoComInteressados[];
  voltaram: number;
}

/**
 * Endereço do site que vai na mensagem:
 * 1. VITE_SITE_URL (build de produção: https://DOMINIO_LOJA/);
 * 2. demonstração do GitHub Pages: a pasta loja/ ao lado do sistema;
 * 3. sistema em "sistema.dominio" → "https://dominio/" (o padrão do deploy/env.exemplo);
 * 4. sem como saber: null (a mensagem sai sem link).
 */
export function linkDoSite(o: { siteUrl?: string; demo: boolean; baseUrl: string; origem: string }): string | null {
  const definido = o.siteUrl?.trim();
  if (definido) return definido;
  if (o.demo) return new URL('../loja/', o.origem + o.baseUrl).href;
  const host = new URL(o.origem).host;
  if (host.startsWith('sistema.') && host.split('.').length > 2) return `https://${host.slice('sistema.'.length)}/`;
  return null;
}

export function linkWhatsAppAviso(produto: string, i: InteressadoAviso, linkSite: string | null): string {
  return linkAvisoChegada({ whatsapp: i.whatsapp, nome: i.nome, produto, linkSite });
}

/** "(11) 98888-7777" a partir dos dígitos guardados. */
export function formatarWhatsApp(d: string): string {
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return d;
}

/** Tira um interessado da lista local (depois de avisado/descartado), sem esperar recarregar. */
export function semInteressado(lista: ListaAviseMe, id: string): ListaAviseMe {
  const produtos = lista.produtos
    .map((p) => ({ ...p, interessados: p.interessados.filter((i) => i.id !== id) }))
    .filter((p) => p.interessados.length > 0);
  return { produtos, voltaram: produtos.filter((p) => p.voltou).length };
}
