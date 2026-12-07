/**
 * O que a API usa de `node:crypto`, para o navegador (ver vite.ts: alias de 'node:crypto').
 * - randomBytes/randomUUID: crypto.getRandomValues / crypto.randomUUID (GitHub Pages é HTTPS).
 * - createHash('sha256'): @noble/hashes (síncrono, como no Node).
 * - scrypt: @noble/hashes com os MESMOS parâmetros padrão do Node (N=16384, r=8, p=1) → mesmo hash.
 */
import { Buffer } from 'buffer';
import { sha256 } from '@noble/hashes/sha2.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';

const texto = new TextEncoder();
const bytes = (v: string | Uint8Array) => (typeof v === 'string' ? texto.encode(v) : v);

export function randomBytes(n: number): Buffer {
  const b = Buffer.alloc(n);
  globalThis.crypto.getRandomValues(b);
  return b;
}

export function randomUUID(): string {
  return globalThis.crypto.randomUUID();
}

export function createHash(algoritmo: string) {
  if (algoritmo !== 'sha256') throw new Error(`hash não disponível no navegador: ${algoritmo}`);
  const partes: Uint8Array[] = [];
  const h = {
    update(dado: string | Uint8Array) {
      partes.push(bytes(dado));
      return h;
    },
    digest(codificacao?: 'hex' | 'base64' | 'base64url') {
      const d = Buffer.from(sha256(Buffer.concat(partes)));
      return codificacao ? d.toString(codificacao) : d;
    },
  };
  return h;
}

export function scrypt(
  senha: string | Uint8Array,
  sal: Uint8Array,
  tamanho: number,
  pronto: (erro: Error | null, derivada?: Buffer) => void,
): void {
  scryptAsync(bytes(senha), sal, { N: 16384, r: 8, p: 1, dkLen: tamanho }).then(
    (d) => pronto(null, Buffer.from(d)),
    (e: unknown) => pronto(e instanceof Error ? e : new Error(String(e))),
  );
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) throw new RangeError('tamanhos diferentes');
  let dif = 0;
  for (let i = 0; i < a.length; i++) dif |= a[i]! ^ b[i]!;
  return dif === 0;
}
