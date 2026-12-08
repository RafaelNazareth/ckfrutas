/**
 * Regras de tela do estoque (puras, testadas em logica.test.ts).
 * Quantidade em milésimos (1 kg = 1000, 1 un = 1000); dinheiro em centavos.
 */
import { abaixoDoMinimo, listaReposicao, UNIDADES, type TipoMovimentacao, type Unidade } from '@frutas/dominio';
import { formatarQuantidade } from '../../formatos.ts';

// ---------- tipos da API (apps/api/src/rotas/estoque.ts) ----------

/** GET /api/fornecedores */
export interface Fornecedor {
  id: string;
  nome: string;
  telefone: string | null;
  ativo: boolean;
}

/** GET /api/estoque/:produtoId/movimentacoes */
export interface Movimentacao {
  id: string;
  tipo: TipoMovimentacao;
  deltaMilesimos: number;
  custoUnitarioCentavos: number | null;
  motivo: string | null;
  origemTipo: string | null;
  usuarioNome: string | null;
  ocorridoEm: string;
}

/** O que a tela precisa de um produto (subconjunto de `Produto` em api/tipos.ts). */
export interface ProdutoResumo {
  id: string;
  codigoCurto: number;
  nome: string;
  unidade: Unidade;
  saldoMilesimos: number;
  esgotadoManual: boolean;
  fotoUrl?: string | null;
}

// ---------- busca ----------

export function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
}

/**
 * Busca por nome (sem acento, qualquer parte) ou pelo código curto do livrinho.
 * Código exato vem primeiro, depois códigos que começam com o número, depois nomes.
 */
export function filtrarProdutos<T extends Pick<ProdutoResumo, 'codigoCurto' | 'nome'>>(
  produtos: readonly T[],
  busca: string,
  limite = Infinity,
): T[] {
  const b = normalizar(busca);
  if (!b) return produtos.slice(0, limite);
  const ehNumero = /^\d+$/.test(b);
  const pontos = (p: T): number => {
    if (ehNumero) {
      const c = String(p.codigoCurto);
      if (c === b) return 3;
      if (c.startsWith(b)) return 2;
    }
    const n = normalizar(p.nome);
    if (n.startsWith(b)) return 1.5;
    return n.includes(b) ? 1 : 0;
  };
  return produtos
    .map((p) => ({ p, s: pontos(p) }))
    .filter((x) => x.s > 0)
    .sort((a, z) => z.s - a.s)
    .slice(0, limite)
    .map((x) => x.p);
}

// ---------- situação do saldo ----------

export type SituacaoSaldo = 'NEGATIVO' | 'ZERADO' | 'OK';

export function situacaoSaldo(saldoMilesimos: number): SituacaoSaldo {
  if (saldoMilesimos < 0) return 'NEGATIVO';
  if (saldoMilesimos === 0) return 'ZERADO';
  return 'OK';
}

export type FiltroEstoque = 'TODOS' | 'ATENCAO' | 'ESGOTADOS' | 'MINIMO';

/**
 * ATENCAO = saldo zerado ou negativo; ESGOTADOS = marcados como esgotado à mão;
 * MINIMO = saldo igual ou abaixo do estoque mínimo (regra do dominio), o mais longe do mínimo primeiro.
 */
export function aplicarFiltro<
  T extends Pick<ProdutoResumo, 'saldoMilesimos' | 'esgotadoManual'> & { estoqueMinimoMilesimos?: number | null },
>(produtos: readonly T[], filtro: FiltroEstoque): T[] {
  if (filtro === 'ATENCAO') return produtos.filter((p) => p.saldoMilesimos <= 0);
  if (filtro === 'ESGOTADOS') return produtos.filter((p) => p.esgotadoManual);
  if (filtro === 'MINIMO') {
    return listaReposicao(produtos.map((p) => ({ p, ativo: true, saldoMilesimos: p.saldoMilesimos, estoqueMinimoMilesimos: p.estoqueMinimoMilesimos ?? null }))).map(
      (x) => x.p,
    );
  }
  return [...produtos];
}

/** Quantos produtos estão no mínimo ou abaixo (para o indicador e o painel). */
export function contarAbaixoDoMinimo(produtos: readonly { saldoMilesimos: number; estoqueMinimoMilesimos?: number | null }[]): number {
  return produtos.filter((p) => abaixoDoMinimo(p.saldoMilesimos, p.estoqueMinimoMilesimos)).length;
}

// ---------- histórico ----------

const ROTULOS: Record<TipoMovimentacao, string> = {
  ENTRADA: 'Entrada',
  VENDA_BALCAO: 'Venda no balcão',
  VENDA_ATACADO: 'Venda atacado',
  VENDA_ONLINE: 'Venda online',
  CANCELAMENTO_VENDA: 'Venda cancelada',
  DEVOLUCAO: 'Devolução',
  PERDA: 'Perda',
  AJUSTE: 'Ajuste',
};

/** Nome legível do tipo de movimentação. */
export function rotuloMovimentacao(m: Pick<Movimentacao, 'tipo' | 'origemTipo' | 'deltaMilesimos'>): string {
  if (m.tipo === 'ENTRADA' && m.origemTipo === 'COMPRA') return 'Compra';
  if (m.tipo === 'AJUSTE') return m.deltaMilesimos > 0 ? 'Ajuste para mais' : 'Ajuste para menos';
  return ROTULOS[m.tipo] ?? String(m.tipo);
}

/** (1500, 'KG') → "+1,500 kg"; (-2000, 'UN') → "−2 un". */
export function formatarDelta(deltaMilesimos: number, unidade: Unidade): string {
  const sinal = deltaMilesimos > 0 ? '+' : deltaMilesimos < 0 ? '−' : '';
  return `${sinal}${formatarQuantidade(Math.abs(deltaMilesimos), unidade)}`;
}

// ---------- perda / ajuste ----------

export type TipoAjusteTela = 'PERDA' | 'AJUSTE_MAIS' | 'AJUSTE_MENOS';

export const OPCOES_AJUSTE: readonly { valor: TipoAjusteTela; rotulo: string; dica: string }[] = [
  { valor: 'PERDA', rotulo: 'Perda', dica: 'Estragou, amassou, jogou fora' },
  { valor: 'AJUSTE_MENOS', rotulo: 'Ajuste para menos', dica: 'Contou e tinha menos do que o sistema' },
  { valor: 'AJUSTE_MAIS', rotulo: 'Ajuste para mais', dica: 'Contou e tinha mais do que o sistema' },
];

/** Corpo de POST /api/estoque/ajustes: perda e ajuste para menos tiram; ajuste para mais soma. */
export function corpoAjuste(
  produtoId: string,
  tipo: TipoAjusteTela,
  quantidadeMilesimos: number,
  motivo: string,
): { produtoId: string; tipo: 'PERDA' | 'AJUSTE'; deltaMilesimos: number; motivo: string } {
  const q = Math.abs(quantidadeMilesimos);
  return {
    produtoId,
    tipo: tipo === 'PERDA' ? 'PERDA' : 'AJUSTE',
    deltaMilesimos: tipo === 'AJUSTE_MAIS' ? q : -q,
    motivo: motivo.trim(),
  };
}

// ---------- compra ----------

export type ModoCusto = 'UNITARIO' | 'TOTAL';

export interface ItemCompraForm {
  chave: string;
  produto: ProdutoResumo | null;
  quantidadeMilesimos: number | null;
  /** UNITARIO: custo por kg/un. TOTAL: quanto pagou pelo item inteiro. */
  modoCusto: ModoCusto;
  custoCentavos: number | null;
}

/** Qual erro (sufixo de `itens.N.`) cada campo do item apaga ao mudar. */
const ERRO_DO_CAMPO: Record<Exclude<keyof ItemCompraForm, 'chave'>, string> = {
  produto: 'produtoId',
  quantidadeMilesimos: 'quantidadeMilesimos',
  custoCentavos: 'custoUnitarioCentavos',
  modoCusto: 'custoUnitarioCentavos',
};

/**
 * Mudou um item da compra: apaga os erros dos campos mudados naquele item e o aviso geral "itens".
 * Sem nada a apagar, devolve o mesmo objeto (evita render à toa).
 */
export function limparErrosDoItem(
  erros: Record<string, string>,
  indice: number,
  mudanca: Partial<ItemCompraForm>,
): Record<string, string> {
  const apagar = new Set(['itens']);
  for (const campo of Object.keys(mudanca)) {
    const sufixo = ERRO_DO_CAMPO[campo as keyof typeof ERRO_DO_CAMPO];
    if (sufixo) apagar.add(`itens.${indice}.${sufixo}`);
  }
  if (![...apagar].some((k) => k in erros)) return erros;
  return Object.fromEntries(Object.entries(erros).filter(([k]) => !apagar.has(k)));
}

export function itemVazio(chave: string): ItemCompraForm {
  return { chave, produto: null, quantidadeMilesimos: null, modoCusto: 'UNITARIO', custoCentavos: null };
}

function itemEmBranco(i: ItemCompraForm): boolean {
  return !i.produto && i.quantidadeMilesimos === null && i.custoCentavos === null;
}

/**
 * Custo por kg/un que vai para a API (centavos inteiros).
 * No modo TOTAL divide pelo peso e arredonda: a API só guarda custo unitário.
 */
export function custoUnitario(item: Pick<ItemCompraForm, 'modoCusto' | 'custoCentavos' | 'quantidadeMilesimos'>): number | null {
  if (item.custoCentavos === null) return null;
  if (item.modoCusto === 'UNITARIO') return item.custoCentavos;
  const q = item.quantidadeMilesimos;
  if (q === null || q <= 0) return null;
  return Math.round((item.custoCentavos * 1000) / q);
}

/** Subtotal como a API calcula: round(custoUnitario × quantidade / 1000). */
export function subtotalItem(item: Pick<ItemCompraForm, 'modoCusto' | 'custoCentavos' | 'quantidadeMilesimos'>): number | null {
  const c = custoUnitario(item);
  const q = item.quantidadeMilesimos;
  if (c === null || q === null || q <= 0) return null;
  return Math.round((c * q) / 1000);
}

export interface ResumoCompra {
  totalCentavos: number;
  /** Itens preenchidos (com produto) que ainda estão sem custo. */
  itensSemCusto: number;
  itensPreenchidos: number;
}

export function resumoCompra(itens: readonly ItemCompraForm[]): ResumoCompra {
  let totalCentavos = 0;
  let itensSemCusto = 0;
  let itensPreenchidos = 0;
  for (const i of itens) {
    if (!i.produto) continue;
    itensPreenchidos++;
    const s = subtotalItem(i);
    if (s === null) itensSemCusto++;
    else totalCentavos += s;
  }
  return { totalCentavos, itensSemCusto, itensPreenchidos };
}

export interface CorpoCompra {
  fornecedorId?: string;
  observacao?: string;
  ocorridoEm?: string;
  itens: { produtoId: string; quantidadeMilesimos: number; custoUnitarioCentavos?: number }[];
}

export interface FormCompra {
  fornecedorId: string;
  data: string; // AAAA-MM-DD
  observacao: string;
  itens: readonly ItemCompraForm[];
}

/**
 * Data escolhida → `ocorridoEm` da API. Hoje: não manda (a API usa a hora atual).
 * Outro dia: meio-dia no fuso da loja (São Paulo, −03:00, sem horário de verão desde 2019).
 */
export function instanteDaData(data: string, hoje: string): string | undefined {
  if (!data || data === hoje) return undefined;
  return `${data}T12:00:00-03:00`;
}

export type ResultadoCompra =
  | { ok: true; corpo: CorpoCompra; /** índice no corpo → índice no formulário */ indices: number[] }
  | { ok: false; erros: Record<string, string> };

/**
 * Confere o básico e monta o corpo de POST /api/compras. Linhas totalmente vazias são ignoradas.
 * Erros usam as chaves do formulário: `itens.<i>.produtoId`, `itens.<i>.quantidadeMilesimos`, `data`, `itens`.
 */
export function montarCompra(form: FormCompra, hoje: string): ResultadoCompra {
  const erros: Record<string, string> = {};
  const itens: CorpoCompra['itens'] = [];
  const indices: number[] = [];

  if (!form.data) erros.data = 'Informe a data';
  else if (form.data > hoje) erros.data = 'A data não pode ser no futuro';

  form.itens.forEach((i, idx) => {
    if (itemEmBranco(i)) return;
    if (!i.produto) {
      erros[`itens.${idx}.produtoId`] = 'Escolha o produto';
      return;
    }
    const q = i.quantidadeMilesimos;
    if (q === null || q <= 0) {
      erros[`itens.${idx}.quantidadeMilesimos`] = 'Informe a quantidade';
      return;
    }
    if (!UNIDADES[i.produto.unidade].fracionavel && q % 1000 !== 0) {
      erros[`itens.${idx}.quantidadeMilesimos`] = `Use número inteiro de ${UNIDADES[i.produto.unidade].rotulo}`;
      return;
    }
    const c = custoUnitario(i);
    itens.push({ produtoId: i.produto.id, quantidadeMilesimos: q, ...(c !== null ? { custoUnitarioCentavos: c } : {}) });
    indices.push(idx);
  });

  if (itens.length === 0 && Object.keys(erros).every((k) => k === 'data')) erros.itens = 'Adicione pelo menos um produto';
  if (Object.keys(erros).length > 0) return { ok: false, erros };

  const corpo: CorpoCompra = { itens };
  if (form.fornecedorId) corpo.fornecedorId = form.fornecedorId;
  const obs = form.observacao.trim();
  if (obs) corpo.observacao = obs;
  const ocorridoEm = instanteDaData(form.data, hoje);
  if (ocorridoEm) corpo.ocorridoEm = ocorridoEm;
  return { ok: true, corpo, indices };
}

/** Erros por campo vindos da API (`itens.0.quantidadeMilesimos`) → índices do formulário; `ocorridoEm` → `data`. */
export function errosDaApiParaForm(erros: Record<string, string>, indices: readonly number[]): Record<string, string> {
  const r: Record<string, string> = {};
  for (const [campo, msg] of Object.entries(erros)) {
    const m = /^itens\.(\d+)(\..+)?$/.exec(campo);
    if (m) {
      const idxForm = indices[Number(m[1])];
      r[idxForm === undefined ? 'itens' : `itens.${idxForm}${m[2] ?? '.produtoId'}`] = msg;
    } else if (campo === 'ocorridoEm') r.data = msg;
    else r[campo] = msg;
  }
  return r;
}
