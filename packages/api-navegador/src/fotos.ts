/**
 * Fotos de demonstração dos produtos no navegador: as mesmas de img/produtos (fotos.json + fotos/*.webp), que o
 * build da demo copia para o site (pasta `fotos-demo/`). Mesma regra do semeador do terminal (fotosDemo.ts):
 * só produto sem foto enviada, com crédito "autor · licença · fonte".
 */
import { PREFIXO_URL_FOTO } from '../../../apps/api/src/fotos.ts';

interface EntradaFoto {
  codigoCurto: number;
  nome: string;
  arquivo: string;
  autor: string;
  licenca: string;
  fonte: string;
}

export function semeadorFotosDoSite(urlBase: string, origemApi: string) {
  return async (api: typeof fetch, token: string): Promise<void> => {
    const r = await fetch(`${urlBase}fotos.json`);
    if (!r.ok) {
      console.warn(`[demo] ${urlBase}fotos.json não encontrado (HTTP ${r.status}): produtos ficam sem foto`);
      return;
    }
    const entradas = (await r.json()) as EntradaFoto[];
    const auth = { authorization: `Bearer ${token}` };
    const produtos = (await (await api(`${origemApi}/api/produtos?incluirInativos=true`, { headers: auth })).json()) as {
      id: string;
      codigoCurto: number;
      fotoUrl: string | null;
    }[];
    const porCodigo = new Map(produtos.map((p) => [p.codigoCurto, p]));
    // Baixa todas juntas (rede); grava uma por vez (banco).
    const baixadas = await Promise.all(
      entradas.map(async (e) => {
        const produto = porCodigo.get(Number(e.codigoCurto));
        if (!produto || produto.fotoUrl?.startsWith(PREFIXO_URL_FOTO)) return null;
        const arquivo = /\.(webp|jpe?g|png)$/i.test(e.arquivo) ? e.arquivo : `${e.arquivo}.webp`;
        const f = await fetch(`${urlBase}fotos/${arquivo}`).catch(() => null);
        if (!f?.ok) return null;
        return { e, produto, blob: await f.blob() };
      }),
    );
    for (const b of baixadas) {
      if (!b) continue;
      const credito = `${b.e.autor} · ${b.e.licenca} · ${b.e.fonte}`.slice(0, 300);
      const tipo = b.blob.type.startsWith('image/') ? b.blob.type : 'image/webp';
      const res = await api(`${origemApi}/api/produtos/${b.produto.id}/foto?credito=${encodeURIComponent(credito)}`, {
        method: 'POST',
        headers: { ...auth, 'content-type': tipo },
        body: b.blob,
      });
      if (!res.ok) console.warn(`[demo] foto de ${b.e.nome} não gravada: HTTP ${res.status}`);
    }
  };
}
