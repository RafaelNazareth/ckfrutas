import { ErroValorInvalido, type Centavos, type Milesimos } from './dinheiro.ts';
import { formatarDataBR, somarDias, type DataLocal } from './datas.ts';
import { ehUnidade, UNIDADES, type Unidade } from './unidades.ts';

/**
 * Relatórios de vendas (bloco 6 da Fase 1; RF-030…RF-036). Contas puras: a API só busca as linhas no banco.
 * Dinheiro em centavos, quantidade em milésimos (1 kg = 1000).
 *
 * PROVISÓRIO (Q-024, Q-025; registro em docs/analise/22_RELATORIOS.md):
 *  - separação por canal (balcão / atacado / site) ainda não foi confirmada pela cliente (RF-036);
 *  - "mais vendidos" mostra os dois critérios: por valor e por quantidade, esta separada por unidade (RN-REL-05);
 *  - período máximo de 400 dias por consulta (cobre "3 meses" e um ano inteiro com folga; RN-REL-01).
 */

export const CANAIS_RELATORIO = ['BALCAO', 'ATACADO', 'SITE'] as const;
export type CanalRelatorio = (typeof CANAIS_RELATORIO)[number];

export const ROTULO_CANAL: Record<CanalRelatorio, string> = {
  BALCAO: 'Balcão',
  ATACADO: 'Atacado',
  SITE: 'Site',
};

export function ehCanalRelatorio(v: string): v is CanalRelatorio {
  return (CANAIS_RELATORIO as readonly string[]).includes(v);
}

export const MAXIMO_DIAS_RELATORIO = 400;

export interface PeriodoRelatorio {
  de: DataLocal;
  ate: DataLocal;
}

/** Padrão da tela e da API: do dia 1º do mês até hoje. */
export function periodoPadrao(hoje: DataLocal): PeriodoRelatorio {
  return { de: `${hoje.slice(0, 8)}01`, ate: hoje };
}

/** Quantidade de dias entre duas datas locais (ate − de). */
function diferencaDias(de: DataLocal, ate: DataLocal): number {
  somarDias(de, 0); // valida as duas datas (inexistente → ErroValorInvalido)
  somarDias(ate, 0);
  return Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86_400_000);
}

/** Confere o período e devolve quantos dias ele tem (contando o primeiro e o último). */
export function validarPeriodo(p: PeriodoRelatorio): number {
  const dias = diferencaDias(p.de, p.ate) + 1;
  if (dias < 1) throw new ErroValorInvalido('a data inicial deve ser igual ou anterior à data final');
  if (dias > MAXIMO_DIAS_RELATORIO) {
    throw new ErroValorInvalido(`o período pode ter no máximo ${MAXIMO_DIAS_RELATORIO} dias (pedido: ${dias})`);
  }
  return dias;
}

export function diasDoPeriodo(p: PeriodoRelatorio): DataLocal[] {
  const n = validarPeriodo(p);
  return Array.from({ length: n }, (_, i) => somarDias(p.de, i));
}

/** Total ÷ quantidade, arredondado ao centavo (metade para cima). Sem vendas = 0. */
export function ticketMedioRelatorio(totalCentavos: Centavos, quantidade: number): Centavos {
  if (quantidade <= 0) return 0;
  return Math.floor((2 * totalCentavos + quantidade) / (2 * quantidade));
}

// ---------------------------------------------------------------- resumo por canal

export interface TotalCanal {
  totalCentavos: Centavos;
  /** Nº de vendas (balcão), entregas (atacado) ou pedidos pagos (site). */
  quantidade: number;
}

export interface ResumoCanal extends TotalCanal {
  ticketMedioCentavos: Centavos;
  /** Fração (0..1) do total geral. */
  participacao: number;
}

export interface ResumoVendas {
  canais: Record<CanalRelatorio, ResumoCanal>;
  geral: ResumoCanal;
}

export function montarResumo(totais: Partial<Record<CanalRelatorio, TotalCanal>>): ResumoVendas {
  const geralTotal = CANAIS_RELATORIO.reduce((s, c) => s + (totais[c]?.totalCentavos ?? 0), 0);
  const geralQtd = CANAIS_RELATORIO.reduce((s, c) => s + (totais[c]?.quantidade ?? 0), 0);
  const resumo = (t: TotalCanal, participacao: number): ResumoCanal => ({
    totalCentavos: t.totalCentavos,
    quantidade: t.quantidade,
    ticketMedioCentavos: ticketMedioRelatorio(t.totalCentavos, t.quantidade),
    participacao,
  });
  const canais = Object.fromEntries(
    CANAIS_RELATORIO.map((c) => {
      const t = totais[c] ?? { totalCentavos: 0, quantidade: 0 };
      return [c, resumo(t, geralTotal > 0 ? t.totalCentavos / geralTotal : 0)];
    }),
  ) as Record<CanalRelatorio, ResumoCanal>;
  return { canais, geral: resumo({ totalCentavos: geralTotal, quantidade: geralQtd }, geralTotal > 0 ? 1 : 0) };
}

// ---------------------------------------------------------------- série por dia

export interface LinhaDiaCanal {
  data: DataLocal;
  canal: CanalRelatorio;
  totalCentavos: Centavos;
  quantidade: number;
}

export interface PontoDia {
  data: DataLocal;
  totalCentavos: Centavos;
  quantidade: number;
  porCanal: Record<CanalRelatorio, Centavos>;
}

const zeroPorCanal = (): Record<CanalRelatorio, number> => ({ BALCAO: 0, ATACADO: 0, SITE: 0 });

/** Um ponto por dia do período (dias sem venda = zero), para o gráfico e o CSV. */
export function serieDiaria(p: PeriodoRelatorio, linhas: readonly LinhaDiaCanal[]): PontoDia[] {
  const serie = diasDoPeriodo(p).map((data): PontoDia => ({ data, totalCentavos: 0, quantidade: 0, porCanal: zeroPorCanal() }));
  const porData = new Map(serie.map((d) => [d.data, d]));
  for (const l of linhas) {
    const d = porData.get(l.data);
    if (!d) continue;
    d.totalCentavos += l.totalCentavos;
    d.quantidade += l.quantidade;
    d.porCanal[l.canal] += l.totalCentavos;
  }
  return serie;
}

// ---------------------------------------------------------------- por produto

/** Uma linha agregada vinda do banco: produto × unidade × canal. */
export interface LinhaProdutoVendido {
  produtoId: string;
  codigo: number | null;
  nome: string;
  unidade: string;
  canal: CanalRelatorio;
  quantidadeMilesimos: Milesimos;
  valorCentavos: Centavos;
}

export interface QuantidadeValor {
  quantidadeMilesimos: Milesimos;
  valorCentavos: Centavos;
}

export interface ProdutoRelatorio extends QuantidadeValor {
  produtoId: string;
  codigo: number | null;
  nome: string;
  unidade: string;
  porCanal: Record<CanalRelatorio, QuantidadeValor>;
}

/**
 * Soma por produto E unidade (kg e unidade nunca se somam: RF-004/RN-REL-05). Com `canal`, só os números
 * daquele canal (produtos sem venda nele ficam de fora).
 */
export function agregarProdutos(linhas: readonly LinhaProdutoVendido[], canal?: CanalRelatorio): ProdutoRelatorio[] {
  const mapa = new Map<string, ProdutoRelatorio>();
  for (const l of linhas) {
    if (canal && l.canal !== canal) continue;
    const chave = `${l.produtoId}|${l.unidade}`;
    let p = mapa.get(chave);
    if (!p) {
      p = {
        produtoId: l.produtoId,
        codigo: l.codigo,
        nome: l.nome,
        unidade: l.unidade,
        quantidadeMilesimos: 0,
        valorCentavos: 0,
        porCanal: {
          BALCAO: { quantidadeMilesimos: 0, valorCentavos: 0 },
          ATACADO: { quantidadeMilesimos: 0, valorCentavos: 0 },
          SITE: { quantidadeMilesimos: 0, valorCentavos: 0 },
        },
      };
      mapa.set(chave, p);
    }
    p.quantidadeMilesimos += l.quantidadeMilesimos;
    p.valorCentavos += l.valorCentavos;
    p.porCanal[l.canal].quantidadeMilesimos += l.quantidadeMilesimos;
    p.porCanal[l.canal].valorCentavos += l.valorCentavos;
  }
  // Diferente de zero: devolução (Q-015) num período sem a venda aparece negativa, em vez de sumir.
  return [...mapa.values()].filter((p) => p.quantidadeMilesimos !== 0 || p.valorCentavos !== 0);
}

export const ORDENS_PRODUTOS = ['valor', 'quantidade', 'nome'] as const;
export type OrdemProdutos = (typeof ORDENS_PRODUTOS)[number];

const comparadorNome = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

/** Posição da unidade: kg primeiro, depois as demais na ordem do cadastro de unidades; desconhecidas no fim. */
function ordemUnidade(u: string): number {
  if (u === 'KG') return -1;
  const i = Object.keys(UNIDADES).indexOf(u);
  return i === -1 ? 999 : i;
}

/** Cópia ordenada. "quantidade" agrupa por unidade (kg primeiro) e, dentro dela, maior para menor. */
export function ordenarProdutos(lista: readonly ProdutoRelatorio[], ordem: OrdemProdutos): ProdutoRelatorio[] {
  const porNome = (a: ProdutoRelatorio, b: ProdutoRelatorio) => comparadorNome.compare(a.nome, b.nome);
  const copia = [...lista];
  if (ordem === 'nome') return copia.sort(porNome);
  if (ordem === 'valor') return copia.sort((a, b) => b.valorCentavos - a.valorCentavos || porNome(a, b));
  return copia.sort(
    (a, b) => ordemUnidade(a.unidade) - ordemUnidade(b.unidade) || b.quantidadeMilesimos - a.quantidadeMilesimos || porNome(a, b),
  );
}

export interface MaisVendidos {
  porValor: ProdutoRelatorio[];
  /** Um ranking por unidade (kg não se compara com bandeja). */
  porQuantidade: { unidade: string; produtos: ProdutoRelatorio[] }[];
}

export function maisVendidos(lista: readonly ProdutoRelatorio[], n: number): MaisVendidos {
  const porValor = ordenarProdutos(lista, 'valor').slice(0, n);
  const grupos = new Map<string, ProdutoRelatorio[]>();
  for (const p of ordenarProdutos(lista, 'quantidade')) {
    const g = grupos.get(p.unidade) ?? [];
    if (!grupos.has(p.unidade)) grupos.set(p.unidade, g);
    if (g.length < n) g.push(p);
  }
  return { porValor, porQuantidade: [...grupos.entries()].map(([unidade, produtos]) => ({ unidade, produtos })) };
}

// ---------------------------------------------------------------- CSV (Excel em português)

/** Célula de número já formatado: não recebe a proteção contra fórmula (o "-" é sinal de negativo). */
export type CelulaCsv = string | { numero: string };

/** 123456 → "1234,56" (sem milhar, vírgula decimal: o Excel em pt-BR lê como número). */
export function centavosParaCsv(c: Centavos): string {
  const neg = c < 0;
  const abs = Math.abs(c);
  return `${neg ? '-' : ''}${Math.trunc(abs / 100)},${String(abs % 100).padStart(2, '0')}`;
}

/** Quantidade: kg com 3 casas ("1,350"); demais unidades inteiras ("3"). */
export function milesimosParaCsv(q: Milesimos, unidade: string): string {
  const fracionavel = ehUnidade(unidade) ? UNIDADES[unidade].fracionavel : true;
  if (!fracionavel) return String(Math.trunc(q / 1000));
  const neg = q < 0;
  const abs = Math.abs(q);
  return `${neg ? '-' : ''}${Math.trunc(abs / 1000)},${String(abs % 1000).padStart(3, '0')}`;
}

function celulaCsv(c: CelulaCsv): string {
  let t = typeof c === 'string' ? c : c.numero;
  // Texto começando com = + - @ seria lido como fórmula pelo Excel (injeção de CSV): vira texto com apóstrofo.
  if (typeof c === 'string' && /^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return /[";\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

/** CSV para o Excel brasileiro: UTF-8 com BOM, separador ";", fim de linha CRLF. */
export function gerarCsv(linhas: readonly (readonly CelulaCsv[])[]): string {
  return `﻿${linhas.map((l) => l.map(celulaCsv).join(';') + '\r\n').join('')}`;
}

function abreviacao(unidade: string): string {
  return ehUnidade(unidade) ? (UNIDADES[unidade as Unidade].abreviacao as string) : unidade.toLowerCase();
}

/** Relatório por produto (balcão e site; o atacado é lançado só pelo valor, sem produto — ver doc 22). */
export function csvProdutos(lista: readonly ProdutoRelatorio[]): string {
  const n = (s: string) => ({ numero: s });
  const linhas: CelulaCsv[][] = [
    ['Código', 'Produto', 'Unidade', 'Qtd. balcão', 'Valor balcão (R$)', 'Qtd. site', 'Valor site (R$)', 'Qtd. total', 'Valor total (R$)'],
  ];
  const soma = { BALCAO: 0, SITE: 0, total: 0 };
  for (const p of lista) {
    linhas.push([
      p.codigo === null ? '' : String(p.codigo),
      p.nome,
      abreviacao(p.unidade),
      n(milesimosParaCsv(p.porCanal.BALCAO.quantidadeMilesimos, p.unidade)),
      n(centavosParaCsv(p.porCanal.BALCAO.valorCentavos)),
      n(milesimosParaCsv(p.porCanal.SITE.quantidadeMilesimos, p.unidade)),
      n(centavosParaCsv(p.porCanal.SITE.valorCentavos)),
      n(milesimosParaCsv(p.quantidadeMilesimos, p.unidade)),
      n(centavosParaCsv(p.valorCentavos)),
    ]);
    soma.BALCAO += p.porCanal.BALCAO.valorCentavos;
    soma.SITE += p.porCanal.SITE.valorCentavos;
    soma.total += p.valorCentavos;
  }
  linhas.push(['', 'Total', '', '', n(centavosParaCsv(soma.BALCAO)), '', n(centavosParaCsv(soma.SITE)), '', n(centavosParaCsv(soma.total))]);
  return gerarCsv(linhas);
}

/** Relatório por dia: valor de cada canal, total e nº de vendas. */
export function csvDias(serie: readonly PontoDia[]): string {
  const n = (c: number) => ({ numero: centavosParaCsv(c) });
  const linhas: CelulaCsv[][] = [['Data', 'Balcão (R$)', 'Atacado (R$)', 'Site (R$)', 'Total (R$)', 'Vendas']];
  const soma = { ...zeroPorCanal(), total: 0, qtd: 0 };
  for (const d of serie) {
    linhas.push([formatarDataBR(d.data), n(d.porCanal.BALCAO), n(d.porCanal.ATACADO), n(d.porCanal.SITE), n(d.totalCentavos), { numero: String(d.quantidade) }]);
    for (const c of CANAIS_RELATORIO) soma[c] += d.porCanal[c];
    soma.total += d.totalCentavos;
    soma.qtd += d.quantidade;
  }
  linhas.push(['Total', n(soma.BALCAO), n(soma.ATACADO), n(soma.SITE), n(soma.total), { numero: String(soma.qtd) }]);
  return gerarCsv(linhas);
}

// ---------------------------------------------------------------- indicadores (comparação, à vista × fiado)

/**
 * Período de comparação: o mesmo número de dias, imediatamente antes (ex.: 01–30/11 → 02–31/10).
 * PROVISÓRIO (Q-024): a cliente pode preferir "mesmo período do mês/ano passado"; a regra fica só aqui.
 */
export function periodoAnterior(p: PeriodoRelatorio): PeriodoRelatorio {
  const dias = validarPeriodo(p);
  return { de: somarDias(p.de, -dias), ate: somarDias(p.de, -1) };
}

/** (atual − anterior) ÷ anterior. Sem base (anterior ≤ 0) → null: a tela mostra "sem comparação". */
export function variacao(atual: number, anterior: number): number | null {
  if (anterior <= 0) return null;
  return (atual - anterior) / anterior;
}

export interface AVistaFiado {
  aVistaCentavos: Centavos;
  fiadoCentavos: Centavos;
  /** Fração (0..1) do total vendida no fiado. */
  fracaoFiado: number;
}

/**
 * À vista × fiado do período. PROVISÓRIO (Q-024): balcão conforme a forma de pagamento (FIADO = anotado), site
 * sempre à vista (só entra pedido pago) e atacado sempre fiado (entrega lançada no caderno).
 */
export function separarAVistaFiado(e: {
  balcao: Record<'DINHEIRO' | 'PIX' | 'CARTAO_DEBITO' | 'CARTAO_CREDITO' | 'FIADO', Centavos>;
  siteCentavos: Centavos;
  atacadoCentavos: Centavos;
}): AVistaFiado {
  const aVistaCentavos = e.balcao.DINHEIRO + e.balcao.PIX + e.balcao.CARTAO_DEBITO + e.balcao.CARTAO_CREDITO + e.siteCentavos;
  const fiadoCentavos = e.balcao.FIADO + e.atacadoCentavos;
  const total = aVistaCentavos + fiadoCentavos;
  return { aVistaCentavos, fiadoCentavos, fracaoFiado: total > 0 ? fiadoCentavos / total : 0 };
}
