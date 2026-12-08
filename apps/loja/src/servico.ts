/**
 * De onde o site tira os dados:
 * - API (VITE_API_URL definido): o MESMO servidor do caixa e da retaguarda. Estoque, preço e pedidos reais.
 * - DEMONSTRAÇÃO (sem VITE_API_URL): catálogo de exemplo e um "servidor" no próprio navegador
 *   que segue as mesmas regras (@frutas/dominio). Nada é cobrado.
 * - DEMONSTRAÇÃO INTEGRADA (VITE_DEMO_NAVEGADOR=1, GitHub Pages): a API de verdade rodando na página, com o mesmo
 *   banco do sistema de demonstração publicado ao lado (ver DEMO_NAVEGADOR abaixo).
 */
import { ErroValorInvalido, validarPedidoAviso } from '@frutas/dominio';
import { resolverFotoUrl } from './logica/foto.ts';
import { avancarDemo, criarPedidoDemo } from './logica/pedido.ts';
import type { CatalogoLoja, CobrancaPublica, NovoPedidoOnline, PedidoPublico } from './logica/tipos.ts';
import { textoPixDemonstracao } from './logica/qr.ts';

export interface RespostaPedido {
  pedido: PedidoPublico;
  cobranca: CobrancaPublica | null;
}

/** 409 do servidor: estes produtos acabaram enquanto o cliente comprava. */
export class ErroSemEstoque extends Error {
  constructor(public readonly indisponiveis: { produtoId: string; nome: string }[]) {
    super(`Acabou: ${indisponiveis.map((i) => i.nome).join(', ')}`);
  }
}

export interface ServicoLoja {
  modo: 'API' | 'DEMO';
  catalogo(): Promise<CatalogoLoja>;
  criarPedido(novo: NovoPedidoOnline): Promise<RespostaPedido>;
  pedido(codigo: string): Promise<RespostaPedido | null>;
  /** Só onde o pagamento é simulado (demonstração ou gateway SIMULADO da API). */
  simularPagamento(codigo: string): Promise<RespostaPedido>;
  /** Só na demonstração: faz o papel da loja avançando o pedido. */
  avancarComoLoja?(codigo: string): Promise<RespostaPedido>;
  /** "Avise-me quando chegar" (produto esgotado): a loja avisa pelo WhatsApp quando voltar. */
  aviseMe(pedido: PedidoAviseMe): Promise<void>;
  /** Confere o cupom de desconto (doc 32 item K). O pedido confere de novo ao ser criado. */
  validarCupom(codigo: string, subtotalCentavos: number): Promise<CupomValido>;
}

export interface CupomValido {
  codigo: string;
  descricao: string | null;
  descontoCentavos: number;
}

export interface PedidoAviseMe {
  produtoId: string;
  nome: string;
  whatsapp: string;
  /** LGPD: concordou que o número seja usado só para este aviso. */
  aceite: boolean;
}

// ---------- API ----------

function servicoApi(base: string): ServicoLoja {
  async function chamar<T>(caminho: string, init?: RequestInit): Promise<T> {
    const r = await fetch(`${base}${caminho}`, { ...init, headers: { 'content-type': 'application/json', ...init?.headers } });
    const corpo = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (r.status === 409 && Array.isArray(corpo.indisponiveis)) throw new ErroSemEstoque(corpo.indisponiveis as { produtoId: string; nome: string }[]);
    if (!r.ok) throw new Error(typeof corpo.erro === 'string' ? corpo.erro : `Erro ${r.status}`);
    return corpo as T;
  }
  return {
    modo: 'API',
    catalogo: async () => {
      const c = await chamar<CatalogoLoja>('/api/loja/catalogo');
      return { ...c, produtos: c.produtos.map((p) => ({ ...p, fotoUrl: resolverFotoUrl(p.fotoUrl, base) })) };
    },
    criarPedido: (novo) => chamar<RespostaPedido>('/api/loja/pedidos', { method: 'POST', body: JSON.stringify(novo) }),
    pedido: async (codigo) => {
      try {
        return await chamar<RespostaPedido>(`/api/loja/pedidos/${encodeURIComponent(codigo)}`);
      } catch {
        return null;
      }
    },
    simularPagamento: (codigo) => chamar<RespostaPedido>(`/api/loja/pedidos/${encodeURIComponent(codigo)}/simular-pagamento`, { method: 'POST', body: '{}' }),
    aviseMe: async (pedido) => {
      await chamar('/api/loja/avise-me', { method: 'POST', body: JSON.stringify(pedido) });
    },
    validarCupom: (codigo, subtotalCentavos) =>
      chamar<CupomValido>('/api/loja/cupons/validar', { method: 'POST', body: JSON.stringify({ codigo, subtotalCentavos }) }),
  };
}

// ---------- demonstração ----------

const CHAVE_DEMO = 'ckfrutas.loja.demo.pedidos';
const CHAVE_DEMO_AVISOS = 'ckfrutas.loja.demo.avise-me';

function lerDemo(): Record<string, PedidoPublico> {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(CHAVE_DEMO) ?? '{}') as Record<string, PedidoPublico>;
  } catch {
    return {};
  }
}
function gravarDemo(p: PedidoPublico): void {
  try {
    globalThis.localStorage?.setItem(CHAVE_DEMO, JSON.stringify({ ...lerDemo(), [p.codigo]: p }));
  } catch {
    /* sem armazenamento: o pedido some ao recarregar */
  }
}

function cobrancaDemo(p: PedidoPublico): CobrancaPublica | null {
  if (p.status !== 'AGUARDANDO_PAGAMENTO') return null;
  return p.pagamento === 'PIX'
    ? { gateway: 'DEMONSTRACAO', tipo: 'PIX', copiaECola: textoPixDemonstracao(p.numero, p.totalCentavos), expiraEm: p.reservaAte ?? p.criadoEm, simulada: true }
    : { gateway: 'DEMONSTRACAO', tipo: 'CARTAO', urlPagamento: null, simulada: true };
}

function servicoDemo(): ServicoLoja {
  let catalogo: CatalogoLoja | null = null;
  const resposta = (p: PedidoPublico): RespostaPedido => ({ pedido: p, cobranca: cobrancaDemo(p) });
  function avancar(codigo: string): RespostaPedido {
    const p = lerDemo()[codigo];
    if (!p) throw new ErroValorInvalido('pedido não encontrado');
    const novo = avancarDemo(p);
    gravarDemo(novo);
    return resposta(novo);
  }
  return {
    modo: 'DEMO',
    catalogo: async () => {
      const r = await fetch('./dados/catalogo.json', { cache: 'no-cache' });
      if (!r.ok) throw new Error('Catálogo de exemplo não encontrado');
      catalogo = (await r.json()) as CatalogoLoja;
      return catalogo;
    },
    criarPedido: async (novo) => {
      const ja = lerDemo()[novo.idempotencia];
      if (ja) return resposta(ja);
      if (!catalogo) throw new Error('Catálogo ainda não carregou');
      const numero = 1000 + Object.keys(lerDemo()).length + 1;
      const p = criarPedidoDemo(novo, catalogo.produtos, numero, new Date().toISOString());
      gravarDemo(p);
      return resposta(p);
    },
    pedido: async (codigo) => {
      const p = lerDemo()[codigo];
      return p ? resposta(p) : null;
    },
    simularPagamento: async (codigo) => avancar(codigo),
    avancarComoLoja: async (codigo) => avancar(codigo),
    validarCupom: async () => {
      throw new ErroValorInvalido('cupons não funcionam nesta demonstração');
    },
    // Demonstração sem API: valida com as mesmas regras e guarda só neste aparelho (ninguém é avisado de verdade).
    aviseMe: async (pedido) => {
      const d = validarPedidoAviso(pedido);
      const p = catalogo?.produtos.find((x) => x.id === d.produtoId);
      if (!p) throw new ErroValorInvalido('produto não encontrado');
      if (p.situacao === 'DISPONIVEL') throw new ErroValorInvalido('este produto está disponível agora: pode comprar');
      try {
        const lista = JSON.parse(globalThis.localStorage?.getItem(CHAVE_DEMO_AVISOS) ?? '[]') as unknown[];
        globalThis.localStorage?.setItem(CHAVE_DEMO_AVISOS, JSON.stringify([...lista, { ...d, criadoEm: new Date().toISOString() }].slice(-50)));
      } catch {
        /* sem armazenamento: a demonstração segue */
      }
    },
  };
}

const API = import.meta.env.VITE_API_URL?.replace(/\/$/, '');
/**
 * Demonstração com a API dentro do navegador (GitHub Pages, junto com o sistema): o site fala com /api/… da
 * própria página (packages/api-navegador atende), com as regras e o estoque REAIS do sistema de demonstração.
 */
const DEMO_NAVEGADOR = import.meta.env.VITE_DEMO_NAVEGADOR === '1';
export const servico: ServicoLoja = API ? servicoApi(API) : DEMO_NAVEGADOR ? servicoApi('') : servicoDemo();
/** Faixa "Loja de demonstração" e textos de demonstração (catálogo de exemplo OU API no navegador). */
export const MODO_DEMONSTRACAO = servico.modo === 'DEMO' || DEMO_NAVEGADOR;
