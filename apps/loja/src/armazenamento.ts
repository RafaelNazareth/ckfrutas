/** localStorage pode falhar (aba anônima, bloqueio): tudo protegido; sem ele o site funciona, só não lembra. */
import type { ItemCarrinho, PedidoGuardado } from './logica/tipos.ts';

const CARRINHO = 'ckfrutas.loja.carrinho';
const PEDIDOS = 'ckfrutas.loja.meus-pedidos';

function ler<T>(chave: string, padrao: T): T {
  try {
    const t = globalThis.localStorage?.getItem(chave);
    return t ? (JSON.parse(t) as T) : padrao;
  } catch {
    return padrao;
  }
}
function gravar(chave: string, valor: unknown): void {
  try {
    globalThis.localStorage?.setItem(chave, JSON.stringify(valor));
  } catch {
    /* sem armazenamento: segue sem lembrar */
  }
}

export const lerCarrinho = () => ler<ItemCarrinho[]>(CARRINHO, []);
export const gravarCarrinho = (c: ItemCarrinho[]) => gravar(CARRINHO, c);
export const lerPedidos = () => ler<PedidoGuardado[]>(PEDIDOS, []);
export const gravarPedidos = (p: PedidoGuardado[]) => gravar(PEDIDOS, p);
