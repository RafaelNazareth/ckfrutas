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

// ---------- dados do último pedido (preenchem o formulário; "Esquecer meus dados" apaga) ----------

const MEUS_DADOS = 'ckfrutas.loja.meus-dados';
const NAO_LEMBRAR = 'ckfrutas.loja.nao-lembrar-dados';
/** Produtos em que este aparelho já pediu "Avise-me quando chegar" (só para mostrar "pedido feito"). */
const AVISE_ME = 'ckfrutas.loja.avise-me';

export interface DadosLembrados {
  nome: string;
  telefone: string;
  entrega: 'RETIRADA' | 'ENTREGA';
  endereco: string;
}

export function lerMeusDados(): DadosLembrados | null {
  const d = ler<Partial<DadosLembrados> | null>(MEUS_DADOS, null);
  if (!d || typeof d.nome !== 'string' || typeof d.telefone !== 'string') return null;
  return { nome: d.nome, telefone: d.telefone, entrega: d.entrega === 'ENTREGA' ? 'ENTREGA' : 'RETIRADA', endereco: typeof d.endereco === 'string' ? d.endereco : '' };
}
/** Grava os dados do último pedido; se a pessoa desmarcou "lembrar", apaga o que houver. */
export function gravarMeusDados(d: DadosLembrados): void {
  if (lembrarMeusDados()) gravar(MEUS_DADOS, d);
  else esquecerMeusDados();
}
/** "Esquecer meus dados": apaga e deixa de lembrar nos próximos pedidos (até a pessoa marcar de novo). */
export function esquecerMeusDados(): void {
  try {
    globalThis.localStorage?.removeItem(MEUS_DADOS);
  } catch {
    /* sem armazenamento: não havia nada guardado */
  }
  definirLembrarMeusDados(false);
}
/** Preferência (padrão: lembrar). Guardada sem dado pessoal nenhum. */
export const lembrarMeusDados = () => ler<boolean>(NAO_LEMBRAR, false) !== true;
export const definirLembrarMeusDados = (lembrar: boolean) => gravar(NAO_LEMBRAR, !lembrar);

export const lerAviseMe = () => ler<string[]>(AVISE_ME, []);
export const gravarAviseMe = (ids: string[]) => gravar(AVISE_ME, ids.slice(-100));
