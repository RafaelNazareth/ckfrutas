/** Lógica pura das telas de produto (sem React): filtro da lista, formulário e corpo das chamadas. */
import { CODIGO_CURTO_MAX, type Unidade } from '@frutas/dominio';
import type { Produto } from '../../api/tipos.ts';

// ---------- lista ----------

export interface FiltroProdutos {
  busca: string;
  /** '' = todas; 'sem' = sem categoria; senão o id. */
  categoriaId: string;
  incluirInativos: boolean;
}

/** "Laranja Pêra" → "laranja pera" (busca sem acento). */
export function semAcento(t: string): string {
  return t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/**
 * Filtra na tela (o catálogo é pequeno e a API só busca por nome).
 * Número curto = código curto exato; número longo = código de barras (o leitor pode "digitar" no campo de busca).
 */
export function filtrarProdutos(lista: readonly Produto[], f: FiltroProdutos): Produto[] {
  const busca = f.busca.trim();
  const numero = /^\d+$/.test(busca);
  const termo = semAcento(busca);
  return lista.filter((p) => {
    if (!f.incluirInativos && !p.ativo) return false;
    if (f.categoriaId === 'sem' ? p.categoriaId !== null : f.categoriaId && p.categoriaId !== f.categoriaId) return false;
    if (!busca) return true;
    if (numero) {
      if (busca.length <= 5) return p.codigoCurto === Number(busca);
      return p.eanLivrinho === busca || p.codigosBarras.includes(busca);
    }
    return semAcento(p.nome).includes(termo);
  });
}

/** Sugestão de código para produto novo: maior + 1 (inativos contam: código não se reaproveita). */
export function proximoCodigoCurto(lista: readonly Pick<Produto, 'codigoCurto'>[]): number {
  const usados = new Set(lista.map((p) => p.codigoCurto));
  const maior = Math.max(0, ...usados);
  if (maior < CODIGO_CURTO_MAX) return maior + 1;
  for (let c = 1; c <= CODIGO_CURTO_MAX; c++) if (!usados.has(c)) return c;
  return CODIGO_CURTO_MAX;
}

// ---------- formulário ----------

export interface FormProduto {
  nome: string;
  /** '' = sem categoria. */
  categoriaId: string;
  unidade: Unidade;
  precoCentavos: number | null;
  precoAtacadoCentavos: number | null;
  /** Texto do campo (validado ao salvar). */
  codigoCurto: string;
  codigosBarras: string[];
  vendidoOnline: boolean;
  descricaoSite: string;
  ativo: boolean;
  /** Tecla rápida do caixa (botão com a foto do produto, agrupado pela categoria). */
  botaoCaixa: boolean;
  /** Estoque mínimo em milésimos (null = sem mínimo, não alerta). */
  estoqueMinimoMilesimos: number | null;
}

export function formularioVazio(codigoSugerido: number): FormProduto {
  return {
    nome: '',
    categoriaId: '',
    unidade: 'KG',
    precoCentavos: null,
    precoAtacadoCentavos: null,
    codigoCurto: String(codigoSugerido),
    codigosBarras: [],
    vendidoOnline: false,
    descricaoSite: '',
    ativo: true,
    botaoCaixa: false,
    estoqueMinimoMilesimos: null,
  };
}

export function formularioDeProduto(p: Produto): FormProduto {
  return {
    nome: p.nome,
    categoriaId: p.categoriaId ?? '',
    unidade: p.unidade,
    precoCentavos: p.precoCentavos,
    precoAtacadoCentavos: p.precoAtacadoCentavos,
    codigoCurto: String(p.codigoCurto),
    codigosBarras: [...p.codigosBarras],
    vendidoOnline: p.vendidoOnline,
    descricaoSite: p.descricaoSite ?? '',
    ativo: p.ativo,
    botaoCaixa: p.botaoCaixa,
    estoqueMinimoMilesimos: p.estoqueMinimoMilesimos ?? null,
  };
}

function codigoCurtoValido(t: string): number | null {
  const s = t.trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= CODIGO_CURTO_MAX ? n : null;
}

/** Só o básico (vazio, formato). Regra de verdade fica na API. */
export function validarFormulario(f: FormProduto): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.nome.trim()) e.nome = 'Informe o nome';
  if (f.precoCentavos === null) e.precoCentavos = 'Informe o preço';
  if (codigoCurtoValido(f.codigoCurto) === null) e.codigoCurto = `Use um número de 1 a ${CODIGO_CURTO_MAX}`;
  return e;
}

export interface CorpoProduto {
  codigoCurto: number;
  nome: string;
  unidade: Unidade;
  precoCentavos: number;
  precoAtacadoCentavos: number | null;
  categoriaId: string | null;
  vendidoOnline: boolean;
  descricaoSite: string | null;
  codigosBarras: string[];
  botaoCaixa: boolean;
  estoqueMinimoMilesimos: number | null;
}

/** POST /api/produtos (chame depois de validarFormulario sem erros). */
export function corpoNovoProduto(f: FormProduto): CorpoProduto {
  return {
    codigoCurto: codigoCurtoValido(f.codigoCurto) ?? 0,
    nome: f.nome.trim(),
    unidade: f.unidade,
    precoCentavos: f.precoCentavos ?? 0,
    precoAtacadoCentavos: f.precoAtacadoCentavos,
    categoriaId: f.categoriaId || null,
    vendidoOnline: f.vendidoOnline,
    descricaoSite: f.descricaoSite.trim() || null,
    codigosBarras: [...f.codigosBarras],
    botaoCaixa: f.botaoCaixa,
    estoqueMinimoMilesimos: f.estoqueMinimoMilesimos,
  };
}

function mesmaLista(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const x = [...a].sort();
  const y = [...b].sort();
  return x.every((v, i) => v === y[i]);
}

/**
 * PATCH /api/produtos/:id só com o que mudou: não suja o histórico de alterações
 * nem regrava os códigos de barras à toa.
 */
export function corpoAlteracoes(original: Produto, f: FormProduto): Partial<CorpoProduto> & { ativo?: boolean } {
  const novo = corpoNovoProduto(f);
  const c: Partial<CorpoProduto> & { ativo?: boolean } = {};
  if (novo.codigoCurto !== original.codigoCurto) c.codigoCurto = novo.codigoCurto;
  if (novo.nome !== original.nome) c.nome = novo.nome;
  if (novo.unidade !== original.unidade) c.unidade = novo.unidade;
  if (novo.precoCentavos !== original.precoCentavos) c.precoCentavos = novo.precoCentavos;
  if (novo.precoAtacadoCentavos !== original.precoAtacadoCentavos) c.precoAtacadoCentavos = novo.precoAtacadoCentavos;
  if (novo.categoriaId !== original.categoriaId) c.categoriaId = novo.categoriaId;
  if (novo.vendidoOnline !== original.vendidoOnline) c.vendidoOnline = novo.vendidoOnline;
  if (novo.descricaoSite !== original.descricaoSite) c.descricaoSite = novo.descricaoSite;
  if (novo.botaoCaixa !== original.botaoCaixa) c.botaoCaixa = novo.botaoCaixa;
  if (novo.estoqueMinimoMilesimos !== (original.estoqueMinimoMilesimos ?? null)) c.estoqueMinimoMilesimos = novo.estoqueMinimoMilesimos;
  if (!mesmaLista(novo.codigosBarras, original.codigosBarras)) c.codigosBarras = novo.codigosBarras;
  if (f.ativo !== original.ativo) c.ativo = f.ativo;
  return c;
}

/** A API valida com zod (mensagens em inglês): troca por texto da loja; "codigosBarras.1" vira "codigosBarras". */
const MENSAGENS: Record<string, string> = {
  nome: 'Informe o nome (até 120 letras)',
  codigoCurto: `Use um número de 1 a ${CODIGO_CURTO_MAX}`,
  precoCentavos: 'Confira o preço',
  precoAtacadoCentavos: 'Confira o preço de atacado',
  categoriaId: 'Escolha a categoria de novo',
  unidade: 'Escolha a unidade',
  descricaoSite: 'Texto do site muito longo (até 1000 letras)',
  estoqueMinimoMilesimos: 'Confira o estoque mínimo',
};

export function errosPorCampo(daApi: Record<string, string>): Record<string, string> {
  const r: Record<string, string> = {};
  for (const [campo, msg] of Object.entries(daApi)) {
    const base = campo.split('.')[0] ?? campo;
    if (!(base in r)) r[base] = MENSAGENS[base] ?? msg;
  }
  return r;
}
