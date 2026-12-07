/**
 * Dados de contato da loja mostrados no site. Ainda não informados pela cliente (doc 20 §3.9, item 10):
 * enquanto estiverem `null`, o site simplesmente não mostra aquele dado (nada de "a definir" para o comprador).
 */
export const LOJA = {
  nome: 'CK Frutas',
  descricao: 'Distribuidora de frutas frescas e congeladas',
  /** Só dígitos com DDD, ex.: '11988887777'. */
  whatsapp: null as string | null,
  endereco: null as string | null,
  horario: null as string | null,
  cnpj: null as string | null,
};

export function linkWhatsAppLoja(texto: string): string | null {
  return LOJA.whatsapp ? `https://wa.me/55${LOJA.whatsapp}?text=${encodeURIComponent(texto)}` : null;
}
