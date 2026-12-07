/**
 * Módulos do Node que a API importa mas a demonstração no navegador NÃO usa (pg, disco, rede).
 * Importar não quebra; usar dá erro claro. Ver vite.ts (aliases).
 */
function indisponivel(nome: string): never {
  throw new Error(`${nome} não existe na demonstração no navegador`);
}

export const fileURLToPath = (u: string | URL) => String(u);
export const pathToFileURL = (p: string) => new URL(`file://${p}`);
export const join = (...partes: string[]) => partes.join('/');
export const readFile = async () => indisponivel('readFile');
export const readdir = async () => indisponivel('readdir');
export const mkdtemp = async () => indisponivel('mkdtemp');
export const rm = async () => indisponivel('rm');
export const tmpdir = () => '/tmp';
export const spawn = () => indisponivel('spawn');
export const createServer = () => indisponivel('createServer');

class Pool {
  constructor() {
    indisponivel('pg.Pool');
  }
}
export default { Pool, Client: Pool };
