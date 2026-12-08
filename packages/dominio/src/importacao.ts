import { ErroValorInvalido, formatarReais, parseQuantidade, parseReais, type Centavos, type Milesimos } from './dinheiro.ts';
import { CODIGO_CURTO_MAX, eanValido } from './codigos.ts';
import { UNIDADES, descreverQuantidade, type Unidade } from './unidades.ts';
import { validarEstoqueMinimo } from './estoque.ts';
import type { DataLocal } from './datas.ts';

/**
 * Importação por planilha (doc 14 §14.6, dias 2 e 7; doc 23).
 * Tudo aqui é PURO: recebe o texto do arquivo e o que já existe no sistema e devolve a PRÉVIA linha a linha
 * (criar / atualizar / já igual / erro). Quem grava é a tela, pelas rotas de sempre, só depois de confirmar.
 *
 * Arquivo aceito: CSV como o Excel e o Google Planilhas salvam no Brasil.
 *  - separador ";" (Excel pt-BR), "," (Google Planilhas) ou tabulação, detectado pelo cabeçalho;
 *  - UTF-8 (com ou sem BOM), UTF-16 com BOM ("Texto Unicode") ou Windows-1252 (o "CSV" do Excel brasileiro).
 *    Decisão: tenta UTF-8 estrito; se algum byte não for UTF-8 válido, o arquivo inteiro é lido como Windows-1252
 *    (um texto em português em cp1252 quase nunca é UTF-8 válido por acaso).
 */

// ---------------------------------------------------------------- arquivo → texto

/** Bytes 0x80–0x9F do Windows-1252 (o resto coincide com o Latin-1). */
const CP1252_80_9F = [
  0x20ac, 0x81, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x8d, 0x017d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x9d, 0x017e, 0x0178,
];

function decodificarCp1252(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += String.fromCharCode(x >= 0x80 && x <= 0x9f ? CP1252_80_9F[x - 0x80]! : x);
  return s;
}

export type CodificacaoArquivo = 'utf-8' | 'utf-16' | 'windows-1252';

/** Lê os bytes do arquivo escolhido. Recusa planilha do Excel (.xlsx/.xls) pedindo para salvar como CSV. */
export function decodificarArquivoTexto(b: Uint8Array): { texto: string; codificacao: CodificacaoArquivo } {
  if (b.length === 0) throw new ErroValorInvalido('O arquivo está vazio.');
  if (b[0] === 0x50 && b[1] === 0x4b) {
    throw new ErroValorInvalido(
      'Este arquivo é uma planilha do Excel (.xlsx) ou do LibreOffice. No Excel, use Arquivo › Salvar como › "CSV (separado por vírgulas)" e escolha o arquivo .csv.',
    );
  }
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) {
    throw new ErroValorInvalido(
      'Este arquivo é uma planilha antiga do Excel (.xls). No Excel, use Arquivo › Salvar como › "CSV (separado por vírgulas)" e escolha o arquivo .csv.',
    );
  }
  if (b[0] === 0xff && b[1] === 0xfe) return { texto: new TextDecoder('utf-16le').decode(b.subarray(2)), codificacao: 'utf-16' };
  const semBom = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? b.subarray(3) : b;
  try {
    return { texto: new TextDecoder('utf-8', { fatal: true }).decode(semBom), codificacao: 'utf-8' };
  } catch {
    return { texto: decodificarCp1252(semBom), codificacao: 'windows-1252' };
  }
}

// ---------------------------------------------------------------- texto → linhas

export type Separador = ';' | ',' | '\t';

export interface LinhaCsv {
  /** Número da linha no arquivo (1 = cabeçalho), igual ao número da linha no Excel. */
  numero: number;
  celulas: string[];
}

function contarForaDeAspas(linha: string, c: string): number {
  let n = 0;
  let aspas = false;
  for (const ch of linha) {
    if (ch === '"') aspas = !aspas;
    else if (ch === c && !aspas) n++;
  }
  return n;
}

/**
 * Lê CSV (RFC 4180 + o que o Excel faz): aspas com "" escapado, quebra de linha dentro de aspas, CRLF ou LF,
 * linha "sep=;" opcional. Linhas sem nenhum conteúdo (ex.: ";;;") são ignoradas. Células vêm com espaços aparados.
 */
export function lerCsv(textoBruto: string): { separador: Separador; linhas: LinhaCsv[] } {
  let texto = textoBruto.replace(/^﻿/, '');
  let numero = 1;
  let separador: Separador | null = null;
  const sep = /^sep=(.)\r?\n/i.exec(texto);
  if (sep && [';', ',', '\t'].includes(sep[1]!)) {
    separador = sep[1] as Separador;
    texto = texto.slice(sep[0].length);
    numero = 2;
  }
  if (!separador) {
    const primeira = texto.split(/\r?\n/).find((l) => l.trim() !== '') ?? '';
    const contagens = ([';', ',', '\t'] as const).map((c) => [c, contarForaDeAspas(primeira, c)] as const);
    const [melhor] = [...contagens].sort((a, b) => b[1] - a[1]);
    separador = melhor && melhor[1] > 0 ? melhor[0] : ';';
  }

  const linhas: LinhaCsv[] = [];
  let celulas: string[] = [];
  let celula = '';
  let aspas = false;
  let inicio = numero;
  const fecharLinha = () => {
    celulas.push(celula.trim());
    if (celulas.some((c) => c !== '')) linhas.push({ numero: inicio, celulas });
    celulas = [];
    celula = '';
  };
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i]!;
    if (aspas) {
      if (ch === '"') {
        if (texto[i + 1] === '"') {
          celula += '"';
          i++;
        } else aspas = false;
      } else {
        if (ch === '\n') numero++;
        if (ch !== '\r') celula += ch;
      }
    } else if (ch === '"') {
      aspas = true;
    } else if (ch === separador) {
      celulas.push(celula.trim());
      celula = '';
    } else if (ch === '\n') {
      fecharLinha();
      numero++;
      inicio = numero;
    } else if (ch !== '\r') {
      celula += ch;
    }
  }
  if (celula !== '' || celulas.length) fecharLinha();
  return { separador, linhas };
}

// ---------------------------------------------------------------- valores

/** "  Preço (R$) " → "preco": sem acento, minúsculo, só letras/números separados por um espaço. */
export function normalizarTexto(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/r\$/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Valor em reais escrito como no Brasil: "R$ 8,99", "8,99", "8.99", "1.234,50", "7". Nunca usa float. */
export function lerValorEmReais(texto: string, rotulo = 'Valor'): Centavos {
  const limpo = texto.replace(/R\$/gi, '').replace(/[\s ]/g, '');
  if (limpo === '') throw new ErroValorInvalido(`${rotulo} vazio`);
  if (/^-|^\(.*\)$|-$/.test(limpo)) throw new ErroValorInvalido(`${rotulo} negativo ("${texto.trim()}")`);
  try {
    return parseReais(limpo);
  } catch {
    throw new ErroValorInvalido(`${rotulo} "${texto.trim()}" não é um valor válido (use o formato 8,99)`);
  }
}

const SINONIMOS_UNIDADE: Record<string, Unidade> = {};
for (const [u, nomes] of Object.entries({
  KG: ['kg', 'kgs', 'k', 'quilo', 'quilos', 'kilo', 'kilos', 'quilograma', 'quilogramas', 'granel', 'peso'],
  UN: ['un', 'und', 'unid', 'unidade', 'unidades', 'u', 'pc', 'pca', 'peca', 'pecas'],
  BANDEJA: ['bandeja', 'bandejas', 'bdj', 'band', 'bj'],
  CAIXA: ['caixa', 'caixas', 'cx', 'cxs'],
  COPO: ['copo', 'copos'],
  GARRAFA: ['garrafa', 'garrafas', 'gf', 'grf', 'gfa'],
  DUZIA: ['duzia', 'duzias', 'dz'],
} satisfies Record<Unidade, string[]>)) {
  for (const n of nomes) SINONIMOS_UNIDADE[n] = u as Unidade;
}
/** Jeitos de vender que a cliente pode citar mas que o sistema ainda não tem (Q-002). */
const UNIDADES_QUE_FALTAM = ['maco', 'macos', 'mc', 'pacote', 'pacotes', 'pct', 'saco', 'sacos', 'litro', 'litros', 'l', 'lt', 'pote', 'potes', 'cacho', 'cachos', 'molho', 'penca', 'fardo'];
const LISTA_UNIDADES = Object.values(UNIDADES)
  .map((u) => u.rotulo)
  .join(', ');

/** "kg", "Quilo", "por kg", "un", "bandeja", "dúzia"… → unidade do domínio. Unidade que não existe vira erro claro. */
export function lerUnidadePlanilha(texto: string): Unidade {
  const n = normalizarTexto(texto).replace(/^(por|a|o|em) /, '');
  if (n === '') throw new ErroValorInvalido(`Informe como vende (${LISTA_UNIDADES})`);
  const u = SINONIMOS_UNIDADE[n];
  if (u) return u;
  if (UNIDADES_QUE_FALTAM.includes(n)) {
    throw new ErroValorInvalido(
      `A unidade "${texto.trim()}" ainda não existe no sistema. Use uma destas: ${LISTA_UNIDADES} — ou peça para incluir "${texto.trim()}".`,
    );
  }
  throw new ErroValorInvalido(`Unidade "${texto.trim()}" não reconhecida. Use uma destas: ${LISTA_UNIDADES}.`);
}

/** "03/11/2026", "3/11/26" ou "2026-11-03" → "2026-11-03". Recusa data inexistente e data depois de `hoje`. */
export function lerDataPlanilha(texto: string, hoje: DataLocal): DataLocal {
  const t = texto.trim();
  let a: number, m: number, d: number;
  const br = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (br) {
    d = Number(br[1]);
    m = Number(br[2]);
    a = Number(br[3]);
    if (a < 100) a += 2000;
  } else if (iso) {
    a = Number(iso[1]);
    m = Number(iso[2]);
    d = Number(iso[3]);
  } else {
    throw new ErroValorInvalido(`Data "${t}" inválida: use dd/mm/aaaa (ex.: 03/11/2026)`);
  }
  const data = `${String(a).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(`${data}T12:00:00Z`);
  if (Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== data) {
    throw new ErroValorInvalido(`A data "${t}" não existe`);
  }
  if (data > hoje) throw new ErroValorInvalido(`A data "${t}" está no futuro`);
  return data;
}

/** "sim", "s", "x", "1" → true; "não", "n", "0" → false; vazio → null. */
export function lerSimNao(texto: string): boolean | null {
  const n = normalizarTexto(texto);
  if (n === '') return null;
  if (['sim', 's', 'x', '1', 'yes', 'y', 'verdadeiro', 'true'].includes(n)) return true;
  if (['nao', 'n', '0', 'no', 'falso', 'false'].includes(n)) return false;
  throw new ErroValorInvalido(`"${texto.trim()}": escreva sim ou não`);
}

const NOTACAO_CIENTIFICA = /^\d+([.,]\d+)?e[+-]?\d+$/i;

function lerCodigoCurto(texto: string): number {
  const m = /^(\d+)(?:[.,]0+)?$/.exec(texto.trim());
  const n = m ? Number(m[1]) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > CODIGO_CURTO_MAX) {
    throw new ErroValorInvalido(`Código "${texto.trim()}" inválido: use um número inteiro entre 1 e ${CODIGO_CURTO_MAX}`);
  }
  return n;
}

function lerCodigosBarras(texto: string, avisos: string[]): string[] {
  const codigos: string[] = [];
  for (const parte of texto.split(/[\s/|]+/).filter(Boolean)) {
    if (NOTACAO_CIENTIFICA.test(parte)) {
      throw new ErroValorInvalido(
        `O Excel transformou o código de barras em notação científica ("${parte}"). Formate a coluna como Texto e digite o código de novo.`,
      );
    }
    let c = parte.replace(/[.\-]/g, '');
    if (/^\d{12}$/.test(c) && eanValido(`0${c}`)) {
      avisos.push(`Código de barras ${c}: o zero do começo tinha sumido (coisa do Excel); vai como 0${c}.`);
      c = `0${c}`;
    }
    if (!eanValido(c)) throw new ErroValorInvalido(`Código de barras "${parte}" inválido (precisa ser EAN de 8 ou 13 números)`);
    if (!codigos.includes(c)) codigos.push(c);
  }
  if (codigos.length > 10) throw new ErroValorInvalido('No máximo 10 códigos de barras por produto');
  return codigos;
}

function textoOpcional(valor: string, max: number, nome: string): string | null {
  const t = valor.trim();
  if (t === '') return null;
  if (t.length > max) throw new ErroValorInvalido(`${nome} muito longo (máximo ${max} letras)`);
  return t;
}

// ---------------------------------------------------------------- cabeçalho

interface DefColuna<C extends string> {
  campo: C;
  titulo: string;
  obrigatoria: boolean;
  sinonimos: string[];
}

interface Mapa<C extends string> {
  indice: Partial<Record<C, number>>;
  ignoradas: string[];
  erro: string | null;
}

function mapearCabecalho<C extends string>(cabecalho: string[], defs: DefColuna<C>[]): Mapa<C> {
  const indice: Partial<Record<C, number>> = {};
  const ignoradas: string[] = [];
  for (const [i, bruto] of cabecalho.entries()) {
    if (bruto.trim() === '') continue;
    const n = normalizarTexto(bruto);
    const def = defs.find((d) => d.sinonimos.includes(n));
    if (!def) {
      ignoradas.push(bruto.trim());
      continue;
    }
    if (indice[def.campo] !== undefined) {
      return { indice, ignoradas, erro: `A coluna "${def.titulo}" aparece duas vezes no cabeçalho. Deixe só uma.` };
    }
    indice[def.campo] = i;
  }
  const faltam = defs.filter((d) => d.obrigatoria && indice[d.campo] === undefined).map((d) => `"${d.titulo}"`);
  if (faltam.length) {
    const achadas = cabecalho.filter((c) => c.trim() !== '').map((c) => `"${c.trim()}"`).join(', ') || 'nenhuma';
    return {
      indice,
      ignoradas,
      erro: `Não achei ${faltam.length === 1 ? 'a coluna' : 'as colunas'} ${faltam.join(', ')} na primeira linha da planilha. Colunas encontradas: ${achadas}. Use a planilha modelo.`,
    };
  }
  return { indice, ignoradas, erro: null };
}

// ---------------------------------------------------------------- prévia (comum)

export type NivelLinha = 'ok' | 'aviso' | 'erro';
/** CRIAR = novo; ATUALIZAR = já existe e algo muda; IGUAL = já existe e nada muda; ERRO = não será importada. */
export type AcaoImportacao = 'CRIAR' | 'ATUALIZAR' | 'IGUAL' | 'ERRO';

export interface ItemPrevia<D, A> {
  /** Linha da planilha (como no Excel). */
  linha: number;
  /** Nome escrito na planilha (para mostrar mesmo quando a linha tem erro). */
  nome: string;
  acao: AcaoImportacao;
  nivel: NivelLinha;
  erros: string[];
  avisos: string[];
  /** O que muda num registro que já existe (texto pronto para a tela). */
  mudancas: string[];
  dados: D | null;
  existente: A | null;
}

export interface TotaisPrevia {
  criar: number;
  atualizar: number;
  igual: number;
  erro: number;
  /** Linhas que serão importadas, mas com aviso (confira). */
  aviso: number;
}

export interface Previa<I> {
  /** Problema no arquivo inteiro (coluna faltando, nada para importar). Com ele, `itens` vem vazio. */
  erroGeral: string | null;
  colunasIgnoradas: string[];
  itens: I[];
  totais: TotaisPrevia;
}

/** Máximo de linhas por arquivo (envio é linha a linha; acima disso, dividir a planilha). */
export const MAX_LINHAS_IMPORTACAO = 3000;

function totalizar(itens: readonly { acao: AcaoImportacao; nivel: NivelLinha }[]): TotaisPrevia {
  const t: TotaisPrevia = { criar: 0, atualizar: 0, igual: 0, erro: 0, aviso: 0 };
  for (const i of itens) {
    if (i.acao === 'CRIAR') t.criar++;
    else if (i.acao === 'ATUALIZAR') t.atualizar++;
    else if (i.acao === 'IGUAL') t.igual++;
    else t.erro++;
    if (i.nivel === 'aviso') t.aviso++;
  }
  return t;
}

function nivelDe(erros: string[], avisos: string[]): NivelLinha {
  return erros.length ? 'erro' : avisos.length ? 'aviso' : 'ok';
}

/** Lê o arquivo e separa cabeçalho e linhas de dados; devolve erro geral se não der para seguir. */
function prepararPlanilha<C extends string>(
  texto: string,
  defs: DefColuna<C>[],
): { erro: string; mapa: null; linhas: [] } | { erro: null; mapa: Mapa<C>; linhas: LinhaCsv[] } {
  const { linhas } = lerCsv(texto);
  const [cabecalho, ...dados] = linhas;
  if (!cabecalho) return { erro: 'A planilha está vazia.', mapa: null, linhas: [] };
  const mapa = mapearCabecalho(cabecalho.celulas, defs);
  if (mapa.erro) return { erro: mapa.erro, mapa: null, linhas: [] };
  if (dados.length === 0) return { erro: 'A planilha tem só o cabeçalho: nenhuma linha para importar.', mapa: null, linhas: [] };
  if (dados.length > MAX_LINHAS_IMPORTACAO) {
    return { erro: `A planilha tem ${dados.length} linhas; o máximo é ${MAX_LINHAS_IMPORTACAO}. Divida em arquivos menores.`, mapa: null, linhas: [] };
  }
  return { erro: null, mapa, linhas: dados };
}

function celulaDe<C extends string>(mapa: Mapa<C>, l: LinhaCsv) {
  return (campo: C): string => {
    const i = mapa.indice[campo];
    return i === undefined ? '' : (l.celulas[i] ?? '').trim();
  };
}

/** Roda `fn` e, se for erro de regra, guarda a mensagem em `erros` (para juntar todos os problemas da linha). */
function tentar<T>(erros: string[], fn: () => T): T | undefined {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ErroValorInvalido) {
      erros.push(e.message.charAt(0).toUpperCase() + e.message.slice(1));
      return undefined;
    }
    throw e;
  }
}

/** Gera CSV no formato que o Excel brasileiro abre direto: BOM UTF-8, ";" e CRLF. */
export function gerarCsvExcel(linhas: readonly (readonly string[])[]): string {
  const esc = (c: string) => (/[";\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  return '﻿' + linhas.map((l) => l.map(esc).join(';')).join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- produtos

type CampoProduto =
  | 'codigoCurto'
  | 'nome'
  | 'unidade'
  | 'preco'
  | 'precoAtacado'
  | 'categoria'
  | 'codigosBarras'
  | 'vendidoOnline'
  | 'descricaoSite'
  | 'estoqueMinimo';

const COLUNAS_PRODUTO: DefColuna<CampoProduto>[] = [
  { campo: 'codigoCurto', titulo: 'Código', obrigatoria: false, sinonimos: ['codigo', 'cod', 'codigo curto', 'codigo do livrinho', 'codigo livrinho', 'cod livrinho', 'plu', 'n', 'no', 'num', 'numero'] },
  { campo: 'nome', titulo: 'Nome', obrigatoria: true, sinonimos: ['nome', 'produto', 'nome do produto', 'item', 'descricao', 'descricao do produto'] },
  { campo: 'unidade', titulo: 'Como vende', obrigatoria: true, sinonimos: ['como vende', 'unidade', 'un', 'und', 'unid', 'vende por', 'medida', 'unidade de venda', 'tipo de venda'] },
  { campo: 'preco', titulo: 'Preço', obrigatoria: true, sinonimos: ['preco', 'valor', 'preco varejo', 'valor varejo', 'preco de varejo', 'valor de varejo', 'varejo', 'preco unitario', 'preco de venda', 'preco venda'] },
  { campo: 'precoAtacado', titulo: 'Preço atacado', obrigatoria: false, sinonimos: ['preco atacado', 'preco de atacado', 'valor atacado', 'valor de atacado', 'atacado', 'preco no atacado'] },
  { campo: 'categoria', titulo: 'Categoria', obrigatoria: false, sinonimos: ['categoria', 'grupo', 'secao', 'departamento'] },
  { campo: 'codigosBarras', titulo: 'Código de barras', obrigatoria: false, sinonimos: ['codigo de barras', 'codigo barras', 'cod barras', 'cod de barras', 'barras', 'ean', 'gtin', 'codigos de barras'] },
  { campo: 'vendidoOnline', titulo: 'Vender no site', obrigatoria: false, sinonimos: ['vender no site', 'no site', 'site', 'online', 'vende online', 'vender online', 'loja virtual', 'vende no site'] },
  { campo: 'descricaoSite', titulo: 'Descrição no site', obrigatoria: false, sinonimos: ['descricao no site', 'descricao site', 'descricao para o site', 'texto do site'] },
  // Fase 2: coluna opcional (fora da planilha modelo). Vazio = não mexe no mínimo de quem já existe.
  { campo: 'estoqueMinimo', titulo: 'Estoque mínimo', obrigatoria: false, sinonimos: ['estoque minimo', 'minimo', 'estoque min', 'qtd minima', 'quantidade minima', 'minimo em estoque'] },
];

/** O que o sistema já tem (GET /api/produtos?incluirInativos=true). */
export interface ProdutoExistente {
  id: string;
  codigoCurto: number;
  nome: string;
  unidade: string;
  precoCentavos: Centavos;
  precoAtacadoCentavos: Centavos | null;
  ativo: boolean;
  categoriaNome?: string | null;
  estoqueMinimoMilesimos?: Milesimos | null;
}

export interface ProdutoImportado {
  codigoCurto: number;
  /** true = a planilha não trouxe código e o sistema escolheu o próximo livre. */
  codigoSugerido: boolean;
  nome: string;
  unidade: Unidade;
  precoCentavos: Centavos;
  /** null = coluna vazia (não mexe no preço de atacado de quem já existe). */
  precoAtacadoCentavos: Centavos | null;
  categoria: string | null;
  codigosBarras: string[];
  vendidoOnline: boolean | null;
  descricaoSite: string | null;
  /** null = coluna vazia ou ausente (não mexe no mínimo de quem já existe). */
  estoqueMinimoMilesimos: Milesimos | null;
}

export interface ItemPreviaProduto extends ItemPrevia<ProdutoImportado, { id: string; codigoCurto: number; nome: string; ativo: boolean }> {
  /** Só em ATUALIZAR: campos para o PATCH (preços e estoque mínimo; o resto do cadastro não muda pela planilha). */
  atualizar: { precoCentavos?: Centavos; precoAtacadoCentavos?: Centavos; estoqueMinimoMilesimos?: Milesimos } | null;
}

/** Preço acima disso ganha aviso ("8.990" pode ser 8,99 digitado errado). */
const PRECO_ALTO = 1_000_00;

const EXEMPLOS_PRODUTO = [
  ['1', 'Banana prata', 'kg', '6,99', '5,50', 'Frutas', '', 'sim', 'Banana prata madura, vendida por quilo.'],
  ['2', 'Morango', 'bandeja', '12,00', '10,00', 'Frutas', '', 'sim', ''],
  ['30', 'Suco de laranja 300 ml', 'garrafa', '9,00', '', 'Preparados', '', 'não', ''],
];

/** Planilha modelo de produtos (CSV para o Excel). As linhas de exemplo são recusadas se forem importadas sem trocar. */
export function modeloPlanilhaProdutos(): string {
  return gerarCsvExcel([
    ['Código', 'Nome', 'Como vende', 'Preço', 'Preço atacado', 'Categoria', 'Código de barras', 'Vender no site', 'Descrição no site'],
    ...EXEMPLOS_PRODUTO,
  ]);
}

const chaveExemploProduto = (codigo: number, nome: string, preco: Centavos) => `${codigo}|${normalizarTexto(nome)}|${preco}`;
const EXEMPLOS_PRODUTO_CHAVES = new Set(EXEMPLOS_PRODUTO.map((e) => chaveExemploProduto(Number(e[0]), e[1]!, parseReais(e[3]!))));

/**
 * Prévia da importação de produtos. Regras (doc 23):
 *  - acha o produto do sistema pelo CÓDIGO; sem código, pelo NOME (sem acento/caixa);
 *  - código de um produto com outro nome, ou nome que já existe com outro código → erro (não renomeia ninguém);
 *  - já existe → só os PREÇOS são atualizados (unidade/categoria diferentes viram aviso); nada mudou → IGUAL;
 *  - código ou nome repetido dentro da planilha → a segunda linha vira erro;
 *  - sem código e produto novo → próximo código livre (maior código usado + 1), com aviso.
 */
export function analisarPlanilhaProdutos(texto: string, existentes: readonly ProdutoExistente[]): Previa<ItemPreviaProduto> {
  const prep = prepararPlanilha(texto, COLUNAS_PRODUTO);
  if (prep.erro !== null) return { erroGeral: prep.erro, colunasIgnoradas: [], itens: [], totais: totalizar([]) };
  const { mapa, linhas } = prep;

  const porCodigo = new Map(existentes.map((p) => [p.codigoCurto, p]));
  const porNome = new Map<string, ProdutoExistente>();
  for (const p of existentes) if (!porNome.has(normalizarTexto(p.nome))) porNome.set(normalizarTexto(p.nome), p);

  // Próximo código livre: depois do maior usado no sistema OU na planilha (assim não "rouba" código de outra linha).
  let maiorCodigo = existentes.reduce((m, p) => Math.max(m, p.codigoCurto), 0);
  for (const l of linhas) {
    const bruto = celulaDe(mapa, l)('codigoCurto');
    if (/^\d+$/.test(bruto) && Number(bruto) <= CODIGO_CURTO_MAX) maiorCodigo = Math.max(maiorCodigo, Number(bruto));
  }

  const linhaDoCodigo = new Map<number, number>();
  const linhaDoNome = new Map<string, number>();
  const itens: ItemPreviaProduto[] = [];

  for (const l of linhas) {
    const cel = celulaDe(mapa, l);
    const erros: string[] = [];
    const avisos: string[] = [];
    const mudancas: string[] = [];
    const nome = cel('nome').replace(/\s+/g, ' ');
    const item: ItemPreviaProduto = {
      linha: l.numero,
      nome,
      acao: 'ERRO',
      nivel: 'erro',
      erros,
      avisos,
      mudancas,
      dados: null,
      existente: null,
      atualizar: null,
    };
    itens.push(item);

    if (nome === '') erros.push('Informe o nome do produto');
    else if (nome.length > 120) erros.push('Nome muito longo (máximo 120 letras)');
    const codigoInformado = cel('codigoCurto') === '' ? null : tentar(erros, () => lerCodigoCurto(cel('codigoCurto')));
    const unidade = tentar(erros, () => lerUnidadePlanilha(cel('unidade')));
    const preco = tentar(erros, () => {
      if (cel('preco') === '') throw new ErroValorInvalido('Informe o preço');
      const v = lerValorEmReais(cel('preco'), 'Preço');
      if (v <= 0) throw new ErroValorInvalido('O preço precisa ser maior que zero');
      return v;
    });
    const precoAtacado =
      cel('precoAtacado') === ''
        ? null
        : tentar(erros, () => {
            const v = lerValorEmReais(cel('precoAtacado'), 'Preço de atacado');
            if (v <= 0) throw new ErroValorInvalido('O preço de atacado precisa ser maior que zero (deixe vazio se não tiver)');
            return v;
          });
    const categoria = tentar(erros, () => textoOpcional(cel('categoria'), 60, 'Categoria')) ?? null;
    const codigosBarras = tentar(erros, () => lerCodigosBarras(cel('codigosBarras'), avisos)) ?? [];
    const vendidoOnline = tentar(erros, () => lerSimNao(cel('vendidoOnline'))) ?? null;
    const descricaoSite = tentar(erros, () => textoOpcional(cel('descricaoSite'), 1000, 'Descrição no site')) ?? null;
    const minimoTexto = cel('estoqueMinimo').replace(/\s+/g, '');
    const minimoLido: Milesimos | null | undefined =
      minimoTexto === ''
        ? null
        : tentar(erros, () => {
            try {
              return parseQuantidade(minimoTexto);
            } catch {
              throw new ErroValorInvalido(`Estoque mínimo inválido ("${minimoTexto}"): use um número, ex.: 5 ou 2,500`);
            }
          });

    if (codigoInformado != null && preco !== undefined && EXEMPLOS_PRODUTO_CHAVES.has(chaveExemploProduto(codigoInformado, nome, preco))) {
      erros.unshift('Esta é uma linha de exemplo da planilha modelo. Apague-a ou troque pelos seus produtos.');
    }

    // Repetidos na própria planilha (aí não adianta comparar com o sistema: a linha já está fora).
    const chaveNome = normalizarTexto(nome);
    let repetido = false;
    if (codigoInformado != null) {
      const ja = linhaDoCodigo.get(codigoInformado);
      if (ja !== undefined) {
        erros.unshift(`Repetido: o código ${codigoInformado} já aparece na linha ${ja} da planilha`);
        repetido = true;
      } else linhaDoCodigo.set(codigoInformado, l.numero);
    }
    if (chaveNome !== '') {
      const ja = linhaDoNome.get(chaveNome);
      if (ja !== undefined) {
        erros.unshift(`Repetido: "${nome}" já aparece na linha ${ja} da planilha`);
        repetido = true;
      } else linhaDoNome.set(chaveNome, l.numero);
    }

    // Já existe no sistema?
    let existente: ProdutoExistente | undefined;
    if (repetido) {
      // nada
    } else if (codigoInformado != null && nome !== '') {
      const doCodigo = porCodigo.get(codigoInformado);
      const doNome = porNome.get(chaveNome);
      if (doCodigo && normalizarTexto(doCodigo.nome) !== chaveNome) {
        erros.push(
          `O código ${codigoInformado} já é do produto "${doCodigo.nome}" no sistema. Corrija o código (ou, para trocar o nome, edite o produto na tela).`,
        );
      } else if (!doCodigo && doNome) {
        erros.push(`"${doNome.nome}" já existe no sistema com o código ${doNome.codigoCurto}. Use esse código ou deixe a coluna Código vazia.`);
      } else existente = doCodigo;
    } else if (nome !== '') {
      existente = porNome.get(chaveNome);
    }

    // O mínimo vale para a unidade do cadastro (a importação não troca a unidade de quem já existe).
    const unidadeDoMinimo = existente && Object.hasOwn(UNIDADES, existente.unidade) ? (existente.unidade as Unidade) : unidade;
    const estoqueMinimo =
      minimoLido === null || minimoLido === undefined || unidadeDoMinimo === undefined
        ? minimoLido
        : tentar(erros, () => validarEstoqueMinimo(unidadeDoMinimo, minimoLido));

    if (erros.length || unidade === undefined || preco === undefined || precoAtacado === undefined || estoqueMinimo === undefined) continue;

    if (existente) {
      item.existente = { id: existente.id, codigoCurto: existente.codigoCurto, nome: existente.nome, ativo: existente.ativo };
      const atualizar: NonNullable<ItemPreviaProduto['atualizar']> = {};
      if (preco !== existente.precoCentavos) {
        atualizar.precoCentavos = preco;
        mudancas.push(`Preço: ${formatarReais(existente.precoCentavos)} → ${formatarReais(preco)}`);
      }
      if (precoAtacado !== null && precoAtacado !== existente.precoAtacadoCentavos) {
        atualizar.precoAtacadoCentavos = precoAtacado;
        const antes = existente.precoAtacadoCentavos === null ? '—' : formatarReais(existente.precoAtacadoCentavos);
        mudancas.push(`Preço atacado: ${antes} → ${formatarReais(precoAtacado)}`);
      }
      if (estoqueMinimo !== null && estoqueMinimo !== (existente.estoqueMinimoMilesimos ?? null)) {
        atualizar.estoqueMinimoMilesimos = estoqueMinimo;
        const q = (m: Milesimos) => descreverQuantidade(existente.unidade as Unidade, m);
        const antes = existente.estoqueMinimoMilesimos == null || !Object.hasOwn(UNIDADES, existente.unidade) ? '—' : q(existente.estoqueMinimoMilesimos);
        mudancas.push(`Estoque mínimo: ${antes} → ${Object.hasOwn(UNIDADES, existente.unidade) ? q(estoqueMinimo) : estoqueMinimo}`);
      }
      if (unidade !== existente.unidade) {
        const rotulo = (u: string) => (Object.hasOwn(UNIDADES, u) ? UNIDADES[u as Unidade].rotulo : u);
        avisos.push(
          `No sistema ele é vendido por ${rotulo(existente.unidade)}; a planilha diz ${rotulo(unidade)}. A unidade não é trocada pela importação (troque na tela do produto, se for o caso).`,
        );
      }
      if (categoria && existente.categoriaNome !== undefined && normalizarTexto(categoria) !== normalizarTexto(existente.categoriaNome ?? '')) {
        avisos.push(`Categoria no sistema: ${existente.categoriaNome ?? 'nenhuma'}. A categoria não é trocada pela importação.`);
      }
      if (!existente.ativo) avisos.push('Este produto está desativado no sistema: os preços são atualizados, mas ele continua desativado.');
      item.atualizar = Object.keys(atualizar).length ? atualizar : null;
      item.acao = item.atualizar ? 'ATUALIZAR' : 'IGUAL';
    } else {
      item.acao = 'CRIAR';
      if (preco > PRECO_ALTO) avisos.push(`Preço alto (${formatarReais(preco)}): confira se não faltou a vírgula.`);
    }
    if (precoAtacado !== null && precoAtacado > preco) avisos.push('Preço de atacado maior que o de varejo: confira.');

    let codigo = existente?.codigoCurto ?? codigoInformado ?? null;
    let sugerido = false;
    if (codigo === null) {
      if (maiorCodigo >= CODIGO_CURTO_MAX) {
        erros.push('Sem código na planilha e não há código livre: informe o código.');
        item.acao = 'ERRO';
        item.nivel = 'erro';
        continue;
      }
      codigo = ++maiorCodigo;
      sugerido = true;
      avisos.push(`Sem código na planilha: vai receber o código ${codigo}.`);
    }
    item.dados = {
      codigoCurto: codigo,
      codigoSugerido: sugerido,
      nome: existente?.nome ?? nome,
      unidade,
      precoCentavos: preco,
      precoAtacadoCentavos: precoAtacado,
      categoria,
      codigosBarras,
      vendidoOnline,
      descricaoSite,
      estoqueMinimoMilesimos: estoqueMinimo,
    };
    item.nivel = nivelDe(erros, avisos);
  }
  for (const i of itens) {
    if (i.erros.length) {
      i.acao = 'ERRO';
      i.nivel = 'erro';
      i.dados = null;
      i.atualizar = null;
    }
  }
  return { erroGeral: null, colunasIgnoradas: mapa.ignoradas, itens, totais: totalizar(itens) };
}

// ---------------------------------------------------------------- clientes

type CampoCliente = 'nome' | 'tipo' | 'responsavel' | 'telefone' | 'documento' | 'endereco' | 'observacao' | 'saldo' | 'dataSaldo';

const COLUNAS_CLIENTE: DefColuna<CampoCliente>[] = [
  { campo: 'nome', titulo: 'Nome', obrigatoria: true, sinonimos: ['nome', 'cliente', 'nome do cliente', 'razao social', 'estabelecimento', 'empresa', 'nome fantasia'] },
  { campo: 'tipo', titulo: 'Tipo', obrigatoria: false, sinonimos: ['tipo', 'tipo de cliente', 'atacado ou varejo', 'atacado varejo'] },
  { campo: 'responsavel', titulo: 'Responsável', obrigatoria: false, sinonimos: ['responsavel', 'contato', 'nome do responsavel', 'pessoa de contato'] },
  { campo: 'telefone', titulo: 'Telefone', obrigatoria: false, sinonimos: ['telefone', 'celular', 'whatsapp', 'whats', 'zap', 'fone', 'tel', 'telefone whatsapp', 'telefone ou whatsapp'] },
  { campo: 'documento', titulo: 'CPF ou CNPJ', obrigatoria: false, sinonimos: ['documento', 'cpf', 'cnpj', 'cpf cnpj', 'cpf ou cnpj', 'cnpj cpf', 'doc'] },
  { campo: 'endereco', titulo: 'Endereço', obrigatoria: false, sinonimos: ['endereco', 'endereco de entrega', 'endereco entrega', 'local de entrega'] },
  { campo: 'observacao', titulo: 'Observação', obrigatoria: false, sinonimos: ['observacao', 'observacoes', 'obs', 'anotacao', 'anotacoes'] },
  { campo: 'saldo', titulo: 'Quanto deve', obrigatoria: false, sinonimos: ['quanto deve', 'saldo', 'saldo devedor', 'deve', 'divida', 'saldo inicial', 'valor devido', 'saldo do caderno', 'devendo', 'em aberto', 'valor em aberto'] },
  { campo: 'dataSaldo', titulo: 'Data do saldo', obrigatoria: false, sinonimos: ['data do saldo', 'data', 'data de referencia', 'data referencia', 'data do caderno', 'data da divida'] },
];

/** O que o sistema já tem (GET /api/clientes?incluirInativos=true) + se já há saldo inicial lançado. */
export interface ClienteExistente {
  id: string;
  nome: string;
  tipo: string;
  ativo: boolean;
  /** Já tem lançamento SALDO_INICIAL? null = ainda não conferido (a tela confere antes de mostrar a prévia). */
  temSaldoInicial: boolean | null;
}

export interface ClienteImportado {
  nome: string;
  tipo: 'VAREJO' | 'ATACADO';
  responsavel: string | null;
  telefone: string | null;
  documento: string | null;
  endereco: string | null;
  observacao: string | null;
  /** Saldo inicial do fiado a lançar (null = nenhum). */
  saldoCentavos: Centavos | null;
  /** Data de referência do caderno (null quando não há saldo). */
  dataSaldo: DataLocal | null;
}

export type ItemPreviaCliente = ItemPrevia<ClienteImportado, { id: string; nome: string; ativo: boolean }>;

export interface OpcoesImportacaoClientes {
  /** Hoje no fuso da loja (datas depois disso são recusadas). */
  hoje: DataLocal;
  /** Data do saldo quando a linha não traz data (a tela sugere a segunda do último fechamento). */
  dataPadrao: DataLocal;
  /** Perfil pode lançar saldo inicial (fiado.saldo_inicial)? Sem isso, só o cadastro é importado. */
  podeLancarSaldo: boolean;
  /** Tipo quando a coluna Tipo não existe ou está vazia. Padrão: ATACADO. */
  tipoPadrao?: 'VAREJO' | 'ATACADO';
}

export interface PreviaClientes extends Previa<ItemPreviaCliente> {
  /** Soma dos saldos iniciais que serão lançados (centavos). */
  totalSaldoCentavos: Centavos;
}

const EXEMPLOS_CLIENTE = ['Restaurante Sabor da Terra (exemplo)', 'Lanchonete do Zé (exemplo)'];

/** Planilha modelo de clientes do atacado com o saldo do caderno. */
export function modeloPlanilhaClientes(dataExemplo: DataLocal): string {
  const [a, m, d] = dataExemplo.split('-');
  const data = `${d}/${m}/${a}`;
  return gerarCsvExcel([
    ['Nome', 'Responsável', 'Telefone', 'Endereço', 'CPF ou CNPJ', 'Quanto deve', 'Data do saldo', 'Observação'],
    [EXEMPLOS_CLIENTE[0]!, 'Joana', '(31) 99999-0000', 'Rua das Flores, 120 - Centro', '', '1.250,00', data, 'Entregar antes das 10h'],
    [EXEMPLOS_CLIENTE[1]!, 'José', '(31) 98888-1111', 'Av. Brasil, 45', '', '0', '', ''],
  ]);
}

function lerTipoCliente(texto: string, padrao: 'VAREJO' | 'ATACADO'): 'VAREJO' | 'ATACADO' {
  const n = normalizarTexto(texto);
  if (n === '') return padrao;
  if (['atacado', 'a', 'atac', 'fiado'].includes(n)) return 'ATACADO';
  if (['varejo', 'v', 'balcao'].includes(n)) return 'VAREJO';
  throw new ErroValorInvalido(`Tipo "${texto.trim()}" não reconhecido: escreva atacado ou varejo`);
}

function textoSemNotacao(valor: string, max: number, nome: string): string | null {
  if (NOTACAO_CIENTIFICA.test(valor.replace(/\s/g, ''))) {
    throw new ErroValorInvalido(
      `${nome}: o Excel transformou o número em notação científica ("${valor.trim()}"). Formate a coluna como Texto e digite de novo.`,
    );
  }
  return textoOpcional(valor, max, nome);
}

/**
 * Prévia da importação de clientes (com saldo inicial do caderno). Regras (doc 23):
 *  - acha o cliente pelo NOME (sem acento/caixa/espaços extras); dois iguais no sistema → erro;
 *  - cliente novo → cria (e lança o saldo, se houver);
 *  - cliente que já existe → o cadastro NÃO é alterado; só lança o saldo inicial se ele ainda não tiver um
 *    (se já tiver, IGUAL com aviso: saldo inicial nunca é lançado duas vezes);
 *  - saldo vazio ou zero → nenhum lançamento; negativo → erro; data no futuro → erro.
 */
export function analisarPlanilhaClientes(
  texto: string,
  existentes: readonly ClienteExistente[],
  opcoes: OpcoesImportacaoClientes,
): PreviaClientes {
  const prep = prepararPlanilha(texto, COLUNAS_CLIENTE);
  if (prep.erro !== null) return { erroGeral: prep.erro, colunasIgnoradas: [], itens: [], totais: totalizar([]), totalSaldoCentavos: 0 };
  const { mapa, linhas } = prep;

  const porNome = new Map<string, ClienteExistente[]>();
  for (const c of existentes) {
    const k = normalizarTexto(c.nome);
    porNome.set(k, [...(porNome.get(k) ?? []), c]);
  }
  const exemplos = new Set(EXEMPLOS_CLIENTE.map(normalizarTexto));
  const linhaDoNome = new Map<string, number>();
  const itens: ItemPreviaCliente[] = [];

  for (const l of linhas) {
    const cel = celulaDe(mapa, l);
    const erros: string[] = [];
    const avisos: string[] = [];
    const mudancas: string[] = [];
    const nome = cel('nome').replace(/\s+/g, ' ');
    const chave = normalizarTexto(nome);
    const item: ItemPreviaCliente = { linha: l.numero, nome, acao: 'ERRO', nivel: 'erro', erros, avisos, mudancas, dados: null, existente: null };
    itens.push(item);

    if (nome === '') erros.push('Informe o nome do cliente');
    else if (nome.length > 120) erros.push('Nome muito longo (máximo 120 letras)');
    else if (exemplos.has(chave)) erros.push('Esta é uma linha de exemplo da planilha modelo. Apague-a ou troque pelos seus clientes.');
    if (chave !== '') {
      const ja = linhaDoNome.get(chave);
      if (ja !== undefined) erros.unshift(`Repetido: "${nome}" já aparece na linha ${ja} da planilha`);
      else linhaDoNome.set(chave, l.numero);
    }
    const tipo = tentar(erros, () => lerTipoCliente(cel('tipo'), opcoes.tipoPadrao ?? 'ATACADO'));
    const responsavel = tentar(erros, () => textoOpcional(cel('responsavel'), 120, 'Responsável'));
    const telefone = tentar(erros, () => textoSemNotacao(cel('telefone'), 30, 'Telefone'));
    const documento = tentar(erros, () => textoSemNotacao(cel('documento'), 20, 'CPF ou CNPJ'));
    const endereco = tentar(erros, () => textoOpcional(cel('endereco'), 300, 'Endereço'));
    const observacao = tentar(erros, () => textoOpcional(cel('observacao'), 1000, 'Observação'));
    let saldo = tentar(erros, () => {
      if (cel('saldo') === '') return null;
      const v = lerValorEmReais(cel('saldo'), 'Saldo');
      return v === 0 ? null : v;
    });
    let dataSaldo = saldo
      ? tentar(erros, () => (cel('dataSaldo') === '' ? opcoes.dataPadrao : lerDataPlanilha(cel('dataSaldo'), opcoes.hoje)))
      : null;

    if (saldo && !opcoes.podeLancarSaldo) {
      avisos.push('Seu perfil não pode lançar saldo inicial: só o cadastro será importado (peça a um administrador).');
      saldo = null;
      dataSaldo = null;
    }

    const doSistema = chave ? (porNome.get(chave) ?? []) : [];
    if (doSistema.length > 1) {
      erros.push(`Há ${doSistema.length} clientes chamados "${nome}" no sistema: lance o saldo pela ficha do cliente certo.`);
    }
    if (erros.length || tipo === undefined || saldo === undefined || dataSaldo === undefined) continue;

    const dados: ClienteImportado = {
      nome,
      tipo,
      responsavel: responsavel ?? null,
      telefone: telefone ?? null,
      documento: documento ?? null,
      endereco: endereco ?? null,
      observacao: observacao ?? null,
      saldoCentavos: saldo,
      dataSaldo,
    };
    const existente = doSistema[0];
    if (!existente) {
      item.acao = 'CRIAR';
      if (saldo) mudancas.push(`Saldo inicial: ${formatarReais(saldo)} em ${formatarDataCurta(dataSaldo!)}`);
    } else {
      item.existente = { id: existente.id, nome: existente.nome, ativo: existente.ativo };
      if (!existente.ativo) avisos.push('Este cliente está inativo no sistema.');
      if (!saldo) {
        item.acao = 'IGUAL';
      } else if (existente.temSaldoInicial) {
        avisos.push('Este cliente já tem saldo inicial lançado: não será lançado de novo. Para corrigir, use a ficha do cliente.');
        dados.saldoCentavos = null;
        dados.dataSaldo = null;
        item.acao = 'IGUAL';
      } else {
        item.acao = 'ATUALIZAR';
        mudancas.push(`Saldo inicial: ${formatarReais(saldo)} em ${formatarDataCurta(dataSaldo!)}`);
      }
    }
    item.dados = dados;
    item.nivel = nivelDe(erros, avisos);
  }
  const totalSaldoCentavos = itens.reduce(
    (s, i) => (i.acao === 'CRIAR' || i.acao === 'ATUALIZAR' ? s + (i.dados?.saldoCentavos ?? 0) : s),
    0,
  );
  return { erroGeral: null, colunasIgnoradas: mapa.ignoradas, itens, totais: totalizar(itens), totalSaldoCentavos };
}

function formatarDataCurta(data: DataLocal): string {
  const [a, m, d] = data.split('-');
  return `${d}/${m}/${a}`;
}

