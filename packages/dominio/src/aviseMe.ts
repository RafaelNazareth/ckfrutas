/**
 * "Avise-me quando chegar" (IF-02, Fase 3): o cliente do site deixa nome e WhatsApp num produto esgotado; quando o
 * produto volta, a loja abre o WhatsApp com a mensagem pronta (link wa.me) e marca como avisado.
 * NADA é enviado automaticamente (sem API oficial do WhatsApp).
 *
 * LGPD: o número serve SÓ para este aviso (aceite obrigatório no site). PROVISÓRIO: o texto do aceite e o prazo de
 * guarda dos números ainda não foram vistos pela cliente (perguntar junto com a política de privacidade do site).
 */
import { ErroValorInvalido } from './dinheiro.ts';

export const NOME_LOJA_AVISO = 'CK Frutas';
export const MAXIMO_NOME_AVISO = 60;

/**
 * Telefone brasileiro (com DDD) para WhatsApp, devolvido só com dígitos e SEM o 55: 11 dígitos (celular, começa
 * com 9 depois do DDD) ou 10 (fixo 2–5, aceito porque há WhatsApp Business em fixo). Aceita +55 na frente.
 */
export function normalizarWhatsAppBr(texto: string): string {
  let d = String(texto ?? '').replace(/\D/g, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  const erro = () => new ErroValorInvalido('informe o WhatsApp com DDD, ex.: (11) 98888-7777');
  if (d.length !== 10 && d.length !== 11) throw erro();
  // DDDs brasileiros vão de 11 a 99, sem zero em nenhum dos dois dígitos.
  if (d[0] === '0' || d[1] === '0') throw erro();
  if (d.length === 11 && d[2] !== '9') throw erro();
  if (d.length === 10 && !'2345'.includes(d[2]!)) throw erro();
  if (/^(\d)\1+$/.test(d.slice(2))) throw erro();
  return d;
}

export interface PedidoAvisoValido {
  produtoId: string;
  nome: string;
  whatsapp: string;
}

/** Corpo do POST público (site). `aceite` precisa ser true (LGPD: o número é usado só para este aviso). */
export function validarPedidoAviso(corpo: unknown): PedidoAvisoValido {
  if (!corpo || typeof corpo !== 'object') throw new ErroValorInvalido('pedido de aviso inválido');
  const c = corpo as Record<string, unknown>;
  if (c.aceite !== true) throw new ErroValorInvalido('marque que concorda em receber este aviso no WhatsApp');
  if (typeof c.produtoId !== 'string' || !c.produtoId || c.produtoId.length > 64) throw new ErroValorInvalido('produto inválido');
  const nome = typeof c.nome === 'string' ? c.nome.replace(/\s+/g, ' ').trim() : '';
  if (!nome) throw new ErroValorInvalido('informe o nome');
  if (nome.length > MAXIMO_NOME_AVISO) throw new ErroValorInvalido(`nome muito longo (até ${MAXIMO_NOME_AVISO} letras)`);
  // O nome entra na mensagem que a loja manda: nada de link ou "<>" (evita usar a loja para espalhar golpe).
  if (/https?:|www\.|[<>]/i.test(nome)) throw new ErroValorInvalido('informe só o nome');
  if (typeof c.whatsapp !== 'string') throw new ErroValorInvalido('informe o WhatsApp com DDD, ex.: (11) 98888-7777');
  return { produtoId: c.produtoId, nome, whatsapp: normalizarWhatsAppBr(c.whatsapp) };
}

export interface DadosMensagemAviso {
  nome: string;
  produto: string;
  /** Endereço do site; null = mensagem sem link. */
  linkSite: string | null;
}

/** "Oi Ana! O Morango chegou na CK Frutas: https://…" (só o primeiro nome). */
export function textoAvisoChegada({ nome, produto, linkSite }: DadosMensagemAviso): string {
  const primeiro = nome.trim().split(/\s+/)[0] || nome.trim();
  const inicio = `Oi ${primeiro}! O ${produto} chegou na ${NOME_LOJA_AVISO}`;
  return linkSite ? `${inicio}: ${linkSite}` : `${inicio}!`;
}

/** Link que abre a conversa no WhatsApp (app ou web) com o texto pronto; a pessoa da loja aperta "enviar". */
export function linkAvisoChegada(d: DadosMensagemAviso & { whatsapp: string }): string {
  return `https://wa.me/55${d.whatsapp}?text=${encodeURIComponent(textoAvisoChegada(d))}`;
}
