import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { identificarImagem, PREFIXO_URL_FOTO } from '../fotos.ts';

/**
 * Fotos de DEMONSTRAÇÃO dos produtos (usado por semear-demo.ts e semear-fotos.ts).
 * Lê `img/produtos/fotos.json` (raiz do repositório) — [{ codigoCurto, nome, arquivo, autor, licenca, fonte }] —
 * e `img/produtos/fotos/<arquivo>` (com ou sem a extensão .webp). Para cada produto com aquele código curto que AINDA NÃO tem foto enviada
 * (fotoUrl fora de /api/loja/fotos/), envia pela API (POST /api/produtos/:id/foto) com
 * crédito "autor · licença · fonte". Idempotente. Sem fotos.json: só avisa.
 */

export const PASTA_FOTOS_DEMO = fileURLToPath(new URL('../../../../img/produtos/', import.meta.url));

export interface EntradaFoto {
  codigoCurto: number;
  nome: string;
  arquivo: string;
  autor: string;
  licenca: string;
  fonte: string;
}

/** O que o semeador precisa da API (HTTP de verdade no script; inject nos testes). */
export interface ClienteFotos {
  produtos(): Promise<{ id: string; codigoCurto: number; fotoUrl: string | null }[]>;
  enviar(produtoId: string, dados: Buffer, tipo: string, credito: string): Promise<void>;
}

export interface LogFotos {
  info(mensagem: string): void;
  aviso(mensagem: string): void;
}

const logConsole: LogFotos = { info: (m) => console.log(m), aviso: (m) => console.warn(m) };

export async function semearFotos(
  cliente: ClienteFotos,
  pasta: string = PASTA_FOTOS_DEMO,
  log: LogFotos = logConsole,
): Promise<{ gravadas: number; puladas: number }> {
  const arquivoJson = join(pasta, 'fotos.json');
  let entradas: EntradaFoto[];
  try {
    entradas = JSON.parse(await readFile(arquivoJson, 'utf8')) as EntradaFoto[];
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      log.aviso(`  aviso: ${arquivoJson} não existe; fotos de demonstração puladas`);
      return { gravadas: 0, puladas: 0 };
    }
    throw new Error(`não consegui ler ${arquivoJson}: ${(e as Error).message}`);
  }
  if (!Array.isArray(entradas)) throw new Error(`${arquivoJson} deveria ser uma lista`);

  const porCodigo = new Map((await cliente.produtos()).map((p) => [p.codigoCurto, p]));
  let gravadas = 0;
  let puladas = 0;
  for (const e of entradas) {
    const produto = porCodigo.get(Number(e.codigoCurto));
    if (!produto) {
      log.aviso(`  aviso: foto "${e.arquivo}": produto com código ${e.codigoCurto} (${e.nome}) não existe; pulada`);
      puladas++;
      continue;
    }
    if (produto.fotoUrl?.startsWith(PREFIXO_URL_FOTO)) {
      puladas++;
      continue; // já tem foto enviada: não troca
    }
    const caminho = join(pasta, 'fotos', /\.(webp|jpe?g|png)$/i.test(e.arquivo) ? e.arquivo : `${e.arquivo}.webp`);
    let dados: Buffer;
    try {
      dados = await readFile(caminho);
    } catch {
      log.aviso(`  aviso: ${caminho} não existe; foto de ${e.nome} pulada`);
      puladas++;
      continue;
    }
    const imagem = identificarImagem(dados);
    if (!imagem) {
      log.aviso(`  aviso: ${caminho} não é WebP/JPEG/PNG válido; pulada`);
      puladas++;
      continue;
    }
    await cliente.enviar(produto.id, dados, imagem.tipo, `${e.autor} · ${e.licenca} · ${e.fonte}`);
    gravadas++;
  }
  log.info(`  fotos de produtos: ${gravadas} gravadas, ${puladas} puladas`);
  return { gravadas, puladas };
}

/** Cliente HTTP (fetch) para a API já rodando, com o token de um ADMIN. */
export function clienteHttpFotos(apiUrl: string, token: string): ClienteFotos {
  const base = apiUrl.replace(/\/$/, '');
  const auth = { authorization: `Bearer ${token}` };
  return {
    async produtos() {
      const r = await fetch(`${base}/api/produtos?incluirInativos=true`, { headers: auth });
      if (!r.ok) throw new Error(`GET /api/produtos → HTTP ${r.status}: ${await r.text()}`);
      return (await r.json()) as { id: string; codigoCurto: number; fotoUrl: string | null }[];
    },
    async enviar(produtoId, dados, tipo, credito) {
      const rota = `/api/produtos/${produtoId}/foto?credito=${encodeURIComponent(credito.slice(0, 300))}`;
      const r = await fetch(`${base}${rota}`, {
        method: 'POST',
        headers: { ...auth, 'content-type': tipo },
        body: new Uint8Array(dados),
      });
      if (!r.ok) throw new Error(`POST ${rota} → HTTP ${r.status}: ${await r.text()}`);
    },
  };
}
