/**
 * Foto do produto: a MESMA que a loja envia no cadastro (retaguarda → POST /api/produtos/:id/foto).
 * A API devolve um caminho (/api/loja/fotos/<id>); como o site pode estar em outro domínio, junta com o endereço da API.
 * Na demonstração (GitHub Pages) o catálogo de exemplo aponta para arquivos locais (./fotos/…).
 */
export function resolverFotoUrl(url: string | null | undefined, baseApi: string | undefined): string | null {
  if (!url) return null;
  if (url.startsWith('/') && baseApi) return `${baseApi.replace(/\/$/, '')}${url}`;
  return url;
}
