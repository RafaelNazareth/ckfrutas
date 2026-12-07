/**
 * Foto do produto (migração 006): helpers ÚNICOS para montar a `fotoUrl` que as telas recebem
 * (retaguarda, caixa, loja virtual, pedidos) e para reconhecer a imagem enviada pelos bytes.
 *
 * fotoUrl = '/api/loja/fotos/<foto_id>' se o produto tem foto enviada; senão o `foto_url` antigo (texto livre,
 * migração 001); senão null. A URL é relativa à API: o site/caixa prefixam com o endereço da API.
 */

export const PREFIXO_URL_FOTO = '/api/loja/fotos/';

/** 2 MB (2 × 1024 × 1024 bytes): limite do corpo de POST /api/produtos/:id/foto. */
export const LIMITE_FOTO_BYTES = 2 * 1024 * 1024;

export const TIPOS_FOTO = ['image/webp', 'image/jpeg', 'image/png'] as const;
export type TipoFoto = (typeof TIPOS_FOTO)[number];

export function urlDaFoto(fotoId: string): string {
  return PREFIXO_URL_FOTO + fotoId;
}

/**
 * Expressão SQL da fotoUrl para o produto com o alias dado (ex.: `p`). Use `AS foto_url_tela` no SELECT
 * e leia com {@link fotoUrlDaLinha}.
 */
export function sqlFotoUrl(alias: string): string {
  return `CASE WHEN ${alias}.foto_id IS NOT NULL THEN '${PREFIXO_URL_FOTO}' || ${alias}.foto_id::text ELSE ${alias}.foto_url END`;
}

/** Lê a coluna produzida por {@link sqlFotoUrl}. */
export function fotoUrlDaLinha(valor: unknown): string | null {
  return typeof valor === 'string' && valor.length > 0 ? valor : null;
}

export interface ImagemIdentificada {
  tipo: TipoFoto;
  largura: number | null;
  altura: number | null;
}

const ASSINATURA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Reconhece WebP, JPEG ou PNG pelos bytes mágicos (o Content-Type do envio não é confiável) e, quando o cabeçalho
 * é simples, lê largura/altura (PNG IHDR; JPEG SOFn; WebP VP8/VP8L/VP8X). Devolve null se não for um desses.
 * Não decodifica a imagem inteira: um arquivo corrompido depois do cabeçalho passa (o navegador só não mostra).
 */
export function identificarImagem(b: Uint8Array): ImagemIdentificada | null {
  const buf = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
  if (buf.length >= 8 && buf.subarray(0, 8).equals(ASSINATURA_PNG)) {
    const temIhdr = buf.length >= 24 && buf.toString('ascii', 12, 16) === 'IHDR';
    return {
      tipo: 'image/png',
      largura: temIhdr ? positivo(buf.readUInt32BE(16)) : null,
      altura: temIhdr ? positivo(buf.readUInt32BE(20)) : null,
    };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { tipo: 'image/jpeg', ...tamanhoJpeg(buf) };
  }
  if (buf.length >= 16 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk !== 'VP8 ' && chunk !== 'VP8L' && chunk !== 'VP8X') return null;
    return { tipo: 'image/webp', ...tamanhoWebp(buf, chunk) };
  }
  return null;
}

type Tamanho = { largura: number | null; altura: number | null };
const SEM_TAMANHO: Tamanho = { largura: null, altura: null };

function positivo(n: number): number | null {
  return Number.isInteger(n) && n > 0 && n <= 2_147_483_647 ? n : null;
}

/** Percorre os segmentos até um SOFn (C0–CF, exceto C4 DHT, C8 JPG e CC DAC). */
function tamanhoJpeg(buf: Buffer): Tamanho {
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) return SEM_TAMANHO;
    const marcador = buf[i + 1]!;
    if (marcador === 0xff) {
      i += 1; // preenchimento
      continue;
    }
    if (marcador === 0xd8 || marcador === 0x01 || (marcador >= 0xd0 && marcador <= 0xd7)) {
      i += 2; // marcadores sem tamanho
      continue;
    }
    if (marcador === 0xd9 || marcador === 0xda) return SEM_TAMANHO; // fim ou início dos dados
    const tamanho = buf.readUInt16BE(i + 2);
    if (marcador >= 0xc0 && marcador <= 0xcf && marcador !== 0xc4 && marcador !== 0xc8 && marcador !== 0xcc) {
      if (i + 9 > buf.length) return SEM_TAMANHO;
      return { altura: positivo(buf.readUInt16BE(i + 5)), largura: positivo(buf.readUInt16BE(i + 7)) };
    }
    if (tamanho < 2) return SEM_TAMANHO;
    i += 2 + tamanho;
  }
  return SEM_TAMANHO;
}

function tamanhoWebp(buf: Buffer, chunk: string): Tamanho {
  const d = 20; // início dos dados do primeiro chunk
  if (chunk === 'VP8 ') {
    // frame tag (3 bytes) + código de início 9D 01 2A + largura/altura (14 bits, LE)
    if (buf.length < d + 10 || buf[d + 3] !== 0x9d || buf[d + 4] !== 0x01 || buf[d + 5] !== 0x2a) return SEM_TAMANHO;
    return { largura: positivo(buf.readUInt16LE(d + 6) & 0x3fff), altura: positivo(buf.readUInt16LE(d + 8) & 0x3fff) };
  }
  if (chunk === 'VP8L') {
    if (buf.length < d + 5 || buf[d] !== 0x2f) return SEM_TAMANHO;
    const bits = buf.readUInt32LE(d + 1);
    return { largura: (bits & 0x3fff) + 1, altura: ((bits >>> 14) & 0x3fff) + 1 };
  }
  // VP8X: flags (4 bytes) + largura-1 e altura-1 em 24 bits LE
  if (buf.length < d + 10) return SEM_TAMANHO;
  return { largura: buf.readUIntLE(d + 4, 3) + 1, altura: buf.readUIntLE(d + 7, 3) + 1 };
}
