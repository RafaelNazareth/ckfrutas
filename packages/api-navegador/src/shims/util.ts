/** `node:util` no navegador: só o `promisify` (util.ts da API usa com o scrypt). */
type ComCallback = (...args: any[]) => void;

export function promisify(fn: ComCallback) {
  return (...args: unknown[]) =>
    new Promise((resolver, rejeitar) => {
      fn(...args, (erro: unknown, valor: unknown) => (erro ? rejeitar(erro) : resolver(valor)));
    });
}

export function parseArgs(): never {
  throw new Error('parseArgs não existe no navegador');
}
