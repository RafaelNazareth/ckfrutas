/**
 * Buffer do Node no navegador (pacote `buffer`). Precisa existir ANTES de qualquer módulo da API ser avaliado
 * (fotos.ts usa Buffer.from no topo do arquivo): por isso é o PRIMEIRO import de index.ts, navegador.ts e nucleo.ts.
 *
 * O pacote `buffer` 6 não conhece 'base64url' (o Node conhece; util.ts gera o token de sessão com ele):
 * completamos aqui toString/from com essa codificação.
 */
import { Buffer } from 'buffer';

type ToString = (this: Buffer, codificacao?: string, inicio?: number, fim?: number) => string;
const proto = Buffer.prototype as unknown as { toString: ToString; __base64url?: true };
if (!proto.__base64url && !Buffer.isEncoding('base64url')) {
  const original = proto.toString;
  proto.toString = function (this: Buffer, codificacao?: string, inicio?: number, fim?: number) {
    if (codificacao === 'base64url') {
      return original.call(this, 'base64', inicio, fim).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    return original.call(this, codificacao, inicio, fim);
  };
  const from = Buffer.from.bind(Buffer) as (...a: unknown[]) => Buffer;
  (Buffer as unknown as { from: (...a: unknown[]) => Buffer }).from = (valor: unknown, cod?: unknown, ...resto: unknown[]) =>
    typeof valor === 'string' && cod === 'base64url'
      ? from(valor.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
      : from(valor, cod, ...resto);
  proto.__base64url = true;
}

const g = globalThis as { Buffer?: unknown };
g.Buffer ??= Buffer;
