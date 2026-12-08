import { aplicarDadosLoja } from './loja.ts';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { gravarCarrinho, gravarPedidos, lerCarrinho, lerPedidos } from './armazenamento.ts';
import { alterarQuantidade, definirQuantidade, linhasDoCarrinho, quantidadeInicial, repetirItens, subtotal, textoQuantidade, type LinhaCarrinho } from './logica/carrinho.ts';
import type { CatalogoLoja, ItemCarrinho, PedidoGuardado, ProdutoLoja } from './logica/tipos.ts';
import { servico } from './servico.ts';

/** De quanto em quanto tempo o site confere estoque e preço de novo (o caixa vende ao mesmo tempo). */
const ATUALIZAR_CATALOGO_MS = 60_000;

interface EstadoLoja {
  catalogo: CatalogoLoja | null;
  erro: string | null;
  recarregarCatalogo: () => Promise<void>;
  carrinho: ItemCarrinho[];
  linhas: LinhaCarrinho[];
  /** Itens que estavam no carrinho e esgotaram ou saíram do site. */
  saiuDoCarrinho: string[];
  subtotalCentavos: number;
  quantidadeNoCarrinho: (produtoId: string) => number;
  mudar: (p: ProdutoLoja, direcao: 1 | -1) => void;
  definir: (p: ProdutoLoja, milesimos: number) => void;
  /** Quantidade de itens diferentes no carrinho. */
  quantidadeItens: number;
  carrinhoAberto: boolean;
  abrirCarrinho: () => void;
  fecharCarrinho: () => void;
  /** Produto aberto na janela de detalhes (foto grande + quantidade). */
  produtoAberto: ProdutoLoja | null;
  abrirProduto: (p: ProdutoLoja) => void;
  fecharProduto: () => void;
  termo: string;
  buscar: (t: string) => void;
  /** Busca uma foto do catálogo pelo produto (itens de pedido antigos podem vir sem foto). */
  fotoDe: (produtoId: string) => string | null;
  tirarDoCarrinho: (produtoIds: string[]) => void;
  esvaziar: () => void;
  pedidos: PedidoGuardado[];
  guardarPedido: (p: PedidoGuardado) => void;
  /** "Peça de novo": junta os itens de um pedido anterior ao carrinho. */
  repetir: (itens: ItemCarrinho[]) => void;
  /** Aviso curto no rodapé da tela ("Banana prata: 1 kg no carrinho"). */
  aviso: { id: number; texto: string } | null;
  avisar: (texto: string) => void;
}

const Contexto = createContext<EstadoLoja | null>(null);

export function ProvedorLoja({ children }: { children: ReactNode }) {
  const [catalogo, setCatalogo] = useState<CatalogoLoja | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carrinho, setCarrinho] = useState<ItemCarrinho[]>(lerCarrinho);
  const [pedidos, setPedidos] = useState<PedidoGuardado[]>(lerPedidos);
  const [carrinhoAberto, setCarrinhoAberto] = useState(false);
  const [produtoAberto, setProdutoAberto] = useState<ProdutoLoja | null>(null);
  const [termo, setTermo] = useState('');
  const [aviso, setAviso] = useState<{ id: number; texto: string } | null>(null);
  const avisar = useCallback((texto: string) => setAviso({ id: Date.now(), texto }), []);
  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), 3200);
    return () => clearTimeout(t);
  }, [aviso]);

  const recarregarCatalogo = useCallback(async () => {
    try {
      const c = await servico.catalogo();
      // Antes do setCatalogo: a tela redesenhada já lê os dados novos da loja.
      aplicarDadosLoja(c.loja);
      setCatalogo(c);
      setErro(null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível carregar os produtos');
    }
  }, []);

  useEffect(() => {
    void recarregarCatalogo();
    const t = setInterval(() => void recarregarCatalogo(), ATUALIZAR_CATALOGO_MS);
    return () => clearInterval(t);
  }, [recarregarCatalogo]);

  useEffect(() => gravarCarrinho(carrinho), [carrinho]);
  useEffect(() => gravarPedidos(pedidos), [pedidos]);

  const linhas = useMemo(() => (catalogo ? linhasDoCarrinho(carrinho, catalogo.produtos) : []), [carrinho, catalogo]);
  const saiuDoCarrinho = useMemo(() => {
    if (!catalogo) return [];
    const ativos = new Set(linhas.map((l) => l.produto.id));
    const nomes = new Map(catalogo.produtos.map((p) => [p.id, p.nome]));
    return carrinho.filter((i) => !ativos.has(i.produtoId)).map((i) => nomes.get(i.produtoId) ?? 'Um produto');
  }, [carrinho, linhas, catalogo]);

  const mudar = useCallback(
    (p: ProdutoLoja, d: 1 | -1) => {
      if (d > 0 && p.situacao === 'DISPONIVEL' && !carrinho.some((i) => i.produtoId === p.id)) {
        avisar(`${p.nome}: ${textoQuantidade(p, quantidadeInicial(p))} no carrinho`);
      }
      setCarrinho((c) => alterarQuantidade(c, p, d));
    },
    [carrinho, avisar],
  );
  const definir = useCallback((p: ProdutoLoja, m: number) => setCarrinho((c) => definirQuantidade(c, p, m)), []);
  const fotos = useMemo(() => new Map((catalogo?.produtos ?? []).map((p) => [p.id, p.fotoUrl])), [catalogo]);
  const tirarDoCarrinho = useCallback((ids: string[]) => setCarrinho((c) => c.filter((i) => !ids.includes(i.produtoId))), []);
  const repetir = useCallback(
    (itens: ItemCarrinho[]) => {
      if (!catalogo) return;
      const r = repetirItens(carrinho, itens, catalogo.produtos);
      setCarrinho(r.carrinho);
      avisar(
        r.adicionados === 0
          ? 'Os itens desse pedido estão esgotados agora'
          : `${r.adicionados} ${r.adicionados === 1 ? 'item voltou' : 'itens voltaram'} para o carrinho${r.indisponiveis ? ` (${r.indisponiveis} esgotado${r.indisponiveis > 1 ? 's' : ''})` : ''}`,
      );
    },
    [catalogo, carrinho, avisar],
  );
  const guardarPedido = useCallback((p: PedidoGuardado) => setPedidos((lista) => [p, ...lista.filter((x) => x.codigo !== p.codigo)]), []);

  const valor: EstadoLoja = {
    catalogo,
    erro,
    recarregarCatalogo,
    carrinho,
    linhas,
    saiuDoCarrinho,
    subtotalCentavos: subtotal(linhas),
    quantidadeNoCarrinho: (id) => carrinho.find((i) => i.produtoId === id)?.quantidadeMilesimos ?? 0,
    mudar,
    definir,
    quantidadeItens: linhas.length,
    carrinhoAberto,
    abrirCarrinho: () => setCarrinhoAberto(true),
    fecharCarrinho: () => setCarrinhoAberto(false),
    produtoAberto,
    abrirProduto: setProdutoAberto,
    fecharProduto: () => setProdutoAberto(null),
    termo,
    buscar: setTermo,
    fotoDe: (id) => fotos.get(id) ?? null,
    tirarDoCarrinho,
    esvaziar: () => setCarrinho([]),
    pedidos,
    guardarPedido,
    repetir,
    aviso,
    avisar,
  };
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useLoja(): EstadoLoja {
  const v = useContext(Contexto);
  if (!v) throw new Error('useLoja fora do ProvedorLoja');
  return v;
}
