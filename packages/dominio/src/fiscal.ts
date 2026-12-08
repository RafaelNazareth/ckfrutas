import { ErroValorInvalido, type Centavos, type Milesimos } from './dinheiro.ts';
import type { FormaPagamento } from './venda.ts';

/**
 * NFC-e (modelo 65, SEFAZ-SP) — regras puras (Fase 3, item H; doc 31).
 *
 * SITUAÇÃO HOJE (08/12/2026): o contador ainda não respondeu. NÃO temos regime tributário (CRT), inscrição estadual,
 * certificado A1, CSC, nem NCM/CFOP/CSOSN por produto, nem provedor de emissão. Por isso:
 *  - nada aqui escolhe código fiscal "padrão": NCM/CFOP/CSOSN/CST vêm SEMPRE do cadastro (produto ou categoria);
 *  - o sistema emite em MODO DE TESTE (nota simulada, "SEM VALOR FISCAL") até o contador preencher o checklist.
 * Tudo marcado PROVISÓRIO depende de resposta do contador (perguntas Q-FIS-xx do doc 31).
 */

// ---------------------------------------------------------------- tabelas

export const AMBIENTES_FISCAIS = ['TESTE', 'HOMOLOGACAO', 'PRODUCAO'] as const;
export type AmbienteFiscal = (typeof AMBIENTES_FISCAIS)[number];

export const ROTULO_AMBIENTE: Record<AmbienteFiscal, string> = {
  TESTE: 'Teste (nota simulada, sem valor fiscal)',
  HOMOLOGACAO: 'Homologação da SEFAZ (sem valor fiscal)',
  PRODUCAO: 'Produção (nota de verdade)',
};

export const STATUS_NOTA = ['PENDENTE', 'AUTORIZADA', 'REJEITADA', 'CANCELADA', 'CONTINGENCIA'] as const;
export type StatusNota = (typeof STATUS_NOTA)[number];

export const ROTULO_STATUS_NOTA: Record<StatusNota, string> = {
  PENDENTE: 'Pendente',
  AUTORIZADA: 'Autorizada',
  REJEITADA: 'Rejeitada',
  CANCELADA: 'Cancelada',
  CONTINGENCIA: 'Em contingência',
};

/** Código de Regime Tributário da NF-e (campo CRT). PROVISÓRIO: Q-FIS-01 — qual é o da loja? */
export const CRTS = {
  1: 'Simples Nacional',
  2: 'Simples Nacional — excesso de sublimite de receita bruta',
  3: 'Regime normal',
  4: 'MEI (Simples Nacional — microempreendedor individual)',
} as const;
export type Crt = keyof typeof CRTS;

export function ehCrt(v: unknown): v is Crt {
  return v === 1 || v === 2 || v === 3 || v === 4;
}

/** CRT 1 e 4 usam CSOSN (3 dígitos); CRT 2 e 3 usam CST do ICMS (2 dígitos). */
export function crtUsaCsosn(crt: Crt): boolean {
  return crt === 1 || crt === 4;
}

/** CSOSN (Simples Nacional), tabela da NF-e. Qual usar em cada produto é decisão do contador (Q-FIS-03). */
export const CSOSN = {
  '101': 'Tributada pelo Simples Nacional com permissão de crédito',
  '102': 'Tributada pelo Simples Nacional sem permissão de crédito',
  '103': 'Isenção do ICMS no Simples Nacional para faixa de receita bruta',
  '201': 'Tributada com permissão de crédito e com cobrança do ICMS por ST',
  '202': 'Tributada sem permissão de crédito e com cobrança do ICMS por ST',
  '203': 'Isenção para faixa de receita bruta e com cobrança do ICMS por ST',
  '300': 'Imune',
  '400': 'Não tributada pelo Simples Nacional',
  '500': 'ICMS cobrado anteriormente por ST ou por antecipação',
  '900': 'Outros',
} as const;

/** CST do ICMS (regime normal), tabela da NF-e. */
export const CST_ICMS = {
  '00': 'Tributada integralmente',
  '10': 'Tributada e com cobrança do ICMS por ST',
  '20': 'Com redução de base de cálculo',
  '30': 'Isenta ou não tributada e com cobrança do ICMS por ST',
  '40': 'Isenta',
  '41': 'Não tributada',
  '50': 'Suspensão',
  '51': 'Diferimento',
  '60': 'ICMS cobrado anteriormente por ST',
  '70': 'Com redução de base de cálculo e cobrança do ICMS por ST',
  '90': 'Outras',
} as const;

/** Origem da mercadoria (campo orig). Fruta nacional costuma ser 0, mas quem confirma é o contador (Q-FIS-03). */
export const ORIGENS_MERCADORIA = {
  0: 'Nacional',
  1: 'Estrangeira — importação direta',
  2: 'Estrangeira — adquirida no mercado interno',
  3: 'Nacional, com conteúdo de importação superior a 40% e até 70%',
  4: 'Nacional, produzida conforme processos produtivos básicos',
  5: 'Nacional, com conteúdo de importação inferior ou igual a 40%',
  6: 'Estrangeira — importação direta, sem similar nacional (lista CAMEX)',
  7: 'Estrangeira — adquirida no mercado interno, sem similar nacional (lista CAMEX)',
  8: 'Nacional, com conteúdo de importação superior a 70%',
} as const;

/** Forma de pagamento do caixa → meio de pagamento da NFC-e (tPag). */
export const TPAG: Record<FormaPagamento, string> = {
  DINHEIRO: '01',
  CARTAO_CREDITO: '03',
  CARTAO_DEBITO: '04',
  // Venda "na conta" do cliente: Crédito Loja. PROVISÓRIO: Q-FIS-05 — confirmar com o contador.
  FIADO: '05',
  // PROVISÓRIO: Q-FIS-05 — 17 = Pix dinâmico (cobrança/maquininha); Pix por QR estático da conta = 20.
  PIX: '17',
};

/** Unidade comercial (uCom, até 6 caracteres) a partir da unidade de venda do cadastro. */
const UNIDADE_COMERCIAL: Record<string, string> = {
  UN: 'UN',
  KG: 'KG',
  BANDEJA: 'BDJ',
  CAIXA: 'CX',
  COPO: 'COPO',
  GARRAFA: 'GF',
  DUZIA: 'DZ',
};

export function unidadeComercial(unidade: string): string {
  return UNIDADE_COMERCIAL[unidade] ?? unidade.slice(0, 6).toUpperCase();
}

/** 1350 milésimos → "1.3500" (qCom: ponto decimal, 4 casas, como no XML). */
export function quantidadeComercial(q: Milesimos): string {
  if (!Number.isSafeInteger(q) || q <= 0) throw new ErroValorInvalido('quantidade inválida para a nota');
  return `${Math.trunc(q / 1000)}.${String(q % 1000).padStart(3, '0')}0`;
}

/** NFC-e aceita no máximo 990 itens. */
export const MAXIMO_ITENS_NOTA = 990;
export const MAXIMO_NUMERO_NOTA = 999_999_999;

// ---------------------------------------------------------------- códigos do produto

const limpar = (t: string) => t.replace(/[\s.\-/]/g, '');

/** NCM: 8 dígitos (aceita "0803.90.00"). Devolve só os dígitos. */
export function normalizarNcm(texto: string): string {
  const n = limpar(texto);
  if (!/^\d{8}$/.test(n)) throw new ErroValorInvalido('NCM deve ter 8 dígitos (ex.: 0803.90.00)');
  return n;
}

/** CFOP: 4 dígitos. NFC-e é sempre venda a consumidor dentro do estado: só 5xxx. */
export function normalizarCfop(texto: string): string {
  const c = limpar(texto);
  if (!/^\d{4}$/.test(c)) throw new ErroValorInvalido('CFOP deve ter 4 dígitos (ex.: 5102)');
  if (!c.startsWith('5')) throw new ErroValorInvalido('na NFC-e o CFOP é de saída dentro do estado (começa com 5)');
  return c;
}

export function ehCsosn(c: string): boolean {
  return Object.hasOwn(CSOSN, c);
}
export function ehCstIcms(c: string): boolean {
  return Object.hasOwn(CST_ICMS, c);
}

/**
 * CSOSN (3 dígitos) ou CST do ICMS (2 dígitos). Com o CRT da loja conhecido, confere se combina
 * (Simples/MEI → CSOSN; regime normal → CST). Sem CRT, aceita qualquer um dos dois (o checklist avisa depois).
 */
export function normalizarSituacaoTributaria(texto: string, crt: Crt | null = null): string {
  const c = limpar(texto);
  if (!ehCsosn(c) && !ehCstIcms(c)) {
    throw new ErroValorInvalido('CSOSN (3 dígitos, ex.: 102) ou CST do ICMS (2 dígitos, ex.: 40) inválido');
  }
  if (crt !== null && !situacaoCombinaComCrt(c, crt)) {
    throw new ErroValorInvalido(
      crtUsaCsosn(crt) ? 'no Simples Nacional/MEI use o CSOSN (3 dígitos)' : 'no regime normal use o CST do ICMS (2 dígitos)',
    );
  }
  return c;
}

export function situacaoCombinaComCrt(codigo: string, crt: Crt): boolean {
  return crtUsaCsosn(crt) ? ehCsosn(codigo) : ehCstIcms(codigo);
}

export function validarOrigem(origem: number): number {
  if (!Number.isInteger(origem) || origem < 0 || origem > 8) throw new ErroValorInvalido('origem da mercadoria vai de 0 a 8');
  return origem;
}

// ---------------------------------------------------------------- dados fiscais do produto

export interface DadosFiscais {
  ncm: string | null;
  cfop: string | null;
  /** CSOSN (Simples) ou CST do ICMS (regime normal). */
  situacaoTributaria: string | null;
  origem: number | null;
}

export const DADOS_FISCAIS_VAZIOS: DadosFiscais = { ncm: null, cfop: null, situacaoTributaria: null, origem: null };

/** O produto sobrescreve a categoria campo a campo (vazio no produto = vale o da categoria). */
export function dadosFiscaisEfetivos(produto: Partial<DadosFiscais> | null, categoria: Partial<DadosFiscais> | null): DadosFiscais {
  const p = produto ?? {};
  const c = categoria ?? {};
  return {
    ncm: p.ncm ?? c.ncm ?? null,
    cfop: p.cfop ?? c.cfop ?? null,
    situacaoTributaria: p.situacaoTributaria ?? c.situacaoTributaria ?? null,
    origem: p.origem ?? c.origem ?? null,
  };
}

/** Valida e normaliza o que foi digitado (campos vazios ficam null = "usar o da categoria"). */
export function normalizarDadosFiscais(
  d: { ncm?: string | null; cfop?: string | null; situacaoTributaria?: string | null; origem?: number | null },
  crt: Crt | null,
): DadosFiscais {
  const vazio = (t: string | null | undefined) => (t ?? '').trim() === '';
  return {
    ncm: vazio(d.ncm) ? null : normalizarNcm(d.ncm!),
    cfop: vazio(d.cfop) ? null : normalizarCfop(d.cfop!),
    situacaoTributaria: vazio(d.situacaoTributaria) ? null : normalizarSituacaoTributaria(d.situacaoTributaria!, crt),
    origem: d.origem === null || d.origem === undefined ? null : validarOrigem(d.origem),
  };
}

/** O que falta para o item sair numa nota de verdade ("produto sem dados fiscais"). Vazio = completo. */
export function faltandoDadosFiscais(d: DadosFiscais, crt: Crt | null): string[] {
  const falta: string[] = [];
  if (!d.ncm) falta.push('NCM');
  if (!d.cfop) falta.push('CFOP');
  if (!d.situacaoTributaria) falta.push('CSOSN/CST');
  else if (crt !== null && !situacaoCombinaComCrt(d.situacaoTributaria, crt)) {
    falta.push(crtUsaCsosn(crt) ? 'CSOSN (está com CST)' : 'CST (está com CSOSN)');
  }
  if (d.origem === null) falta.push('origem');
  return falta;
}

export interface ProdutoParaAviso {
  id: string;
  nome: string;
  codigoCurto: number | null;
  fiscal: DadosFiscais;
}

/** Aviso "produto sem dados fiscais": lista quem está incompleto e o que falta. */
export function produtosSemDadosFiscais(produtos: readonly ProdutoParaAviso[], crt: Crt | null) {
  return produtos
    .map((p) => ({ id: p.id, nome: p.nome, codigoCurto: p.codigoCurto, faltando: faltandoDadosFiscais(p.fiscal, crt) }))
    .filter((p) => p.faltando.length > 0);
}

// ---------------------------------------------------------------- CPF / CNPJ

const todosIguais = (t: string) => /^(.)\1+$/.test(t);

export function cpfValido(texto: string): boolean {
  const d = texto.replace(/\D/g, '');
  if (d.length !== 11 || todosIguais(d)) return false;
  const dv = (n: number) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

/**
 * CNPJ numérico ou ALFANUMÉRICO (IN RFB 2.229/2024, em vigor desde julho/2026): 12 caracteres [0-9A-Z] + 2 dígitos.
 * Cada caractere vale (código ASCII − 48); para algarismos dá o próprio número.
 */
export function cnpjValido(texto: string): boolean {
  const c = texto.toUpperCase().replace(/[.\-/\s]/g, '');
  if (!/^[0-9A-Z]{12}\d{2}$/.test(c) || todosIguais(c)) return false;
  const valor = (ch: string) => ch.charCodeAt(0) - 48;
  const dv = (n: number) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let soma = 0;
    for (let i = 0; i < n; i++) soma += valor(c[i]!) * pesos[i]!;
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}

export interface DocumentoConsumidor {
  tipo: 'CPF' | 'CNPJ';
  /** Só dígitos (CNPJ alfanumérico em maiúsculas). */
  numero: string;
}

/** CPF/CNPJ na nota (opcional): vazio = consumidor não identificado (null). */
export function normalizarDocumentoConsumidor(texto: string | null | undefined): DocumentoConsumidor | null {
  const t = (texto ?? '').toUpperCase().replace(/[.\-/\s]/g, '');
  if (t === '') return null;
  if (/^\d{11}$/.test(t)) {
    if (!cpfValido(t)) throw new ErroValorInvalido('CPF inválido: confira os números');
    return { tipo: 'CPF', numero: t };
  }
  if (t.length === 14) {
    if (!cnpjValido(t)) throw new ErroValorInvalido('CNPJ inválido: confira os números');
    return { tipo: 'CNPJ', numero: t };
  }
  throw new ErroValorInvalido('informe um CPF (11 dígitos) ou CNPJ (14 caracteres)');
}

export function formatarDocumento(d: DocumentoConsumidor): string {
  const n = d.numero;
  return d.tipo === 'CPF'
    ? `${n.slice(0, 3)}.${n.slice(3, 6)}.${n.slice(6, 9)}-${n.slice(9)}`
    : `${n.slice(0, 2)}.${n.slice(2, 5)}.${n.slice(5, 8)}/${n.slice(8, 12)}-${n.slice(12)}`;
}

// ---------------------------------------------------------------- inscrição estadual (SP)

/**
 * IE de SP (comércio/indústria): 12 dígitos, dígitos verificadores na 9ª e na 12ª posição (regra do Sintegra/SEFAZ-SP).
 * Ex.: 110.042.490.114.
 */
export function ieSpValida(texto: string): boolean {
  const d = texto.replace(/\D/g, '');
  if (d.length !== 12) return false;
  const n = Array.from(d, Number);
  const p1 = [1, 3, 4, 5, 6, 7, 8, 10];
  const dv1 = (p1.reduce((s, p, i) => s + p * n[i]!, 0) % 11) % 10;
  const p2 = [3, 2, 10, 9, 8, 7, 6, 5, 4, 3, 2];
  const dv2 = (p2.reduce((s, p, i) => s + p * n[i]!, 0) % 11) % 10;
  return dv1 === n[8] && dv2 === n[11];
}

// ---------------------------------------------------------------- configuração da loja

export interface ConfiguracaoFiscal {
  ambiente: AmbienteFiscal;
  cnpj: string | null;
  inscricaoEstadual: string | null;
  razaoSocial: string | null;
  crt: Crt | null;
  serie: number;
  proximoNumero: number;
  /** Identificador do CSC (o "id token", não é segredo). O CSC em si fica fora do banco (FISCAL_CSC). */
  cscId: string | null;
}

/**
 * Série da NFC-e: 1 a 889 (890–999 são reservadas pela SEFAZ para outros usos).
 * PROVISÓRIO: Q-FIS-04 — qual série usar é combinado com o contador (cada caixa pode ter a sua).
 */
export const SERIE_MAXIMA = 889;

export function validarConfiguracaoFiscal(c: ConfiguracaoFiscal): ConfiguracaoFiscal {
  if (!(AMBIENTES_FISCAIS as readonly string[]).includes(c.ambiente)) throw new ErroValorInvalido('ambiente fiscal inválido');
  if (c.crt !== null && !ehCrt(c.crt)) throw new ErroValorInvalido('regime tributário (CRT) vai de 1 a 4');
  let cnpj: string | null = null;
  if (c.cnpj && c.cnpj.trim()) {
    cnpj = c.cnpj.toUpperCase().replace(/[.\-/\s]/g, '');
    if (!cnpjValido(cnpj)) throw new ErroValorInvalido('CNPJ da loja inválido: confira os números');
  }
  let ie: string | null = null;
  if (c.inscricaoEstadual && c.inscricaoEstadual.trim()) {
    ie = c.inscricaoEstadual.replace(/\D/g, '');
    if (!ieSpValida(ie)) throw new ErroValorInvalido('inscrição estadual de SP inválida (12 dígitos): confira os números');
  }
  if (!Number.isInteger(c.serie) || c.serie < 1 || c.serie > SERIE_MAXIMA) {
    throw new ErroValorInvalido(`série da NFC-e vai de 1 a ${SERIE_MAXIMA}`);
  }
  if (!Number.isInteger(c.proximoNumero) || c.proximoNumero < 1 || c.proximoNumero > MAXIMO_NUMERO_NOTA) {
    throw new ErroValorInvalido('próximo número da nota vai de 1 a 999.999.999');
  }
  const cscId = c.cscId?.trim() ? c.cscId.trim() : null;
  if (cscId !== null && !/^\d{1,6}$/.test(cscId)) throw new ErroValorInvalido('identificador do CSC: só números (até 6 dígitos)');
  const razao = c.razaoSocial?.trim() ? c.razaoSocial.trim().slice(0, 120) : null;
  return { ambiente: c.ambiente, cnpj, inscricaoEstadual: ie, razaoSocial: razao, crt: c.crt, serie: c.serie, proximoNumero: c.proximoNumero, cscId };
}

export interface SituacaoFiscal {
  config: ConfiguracaoFiscal;
  /** O emissor escolhido no servidor (FISCAL_EMISSOR) é o simulado? */
  emissorSimulado: boolean;
  /** Segredos lidos do servidor (nunca do banco). */
  cscConfigurado: boolean;
  certificadoConfigurado: boolean;
  produtosSemDadosFiscais: number;
}

export interface ItemChecklist {
  chave: string;
  texto: string;
  ok: boolean;
  /** O que fazer / quem responde. */
  dica: string;
}

/** O que falta para emitir nota DE VERDADE (doc 31). Tudo ok + emissor real + ambiente ≠ TESTE = pronto. */
export function checklistFiscal(s: SituacaoFiscal): ItemChecklist[] {
  const c = s.config;
  return [
    { chave: 'crt', texto: 'Regime tributário (CRT)', ok: c.crt !== null, dica: 'Contador informa (Simples Nacional, MEI ou regime normal).' },
    { chave: 'cnpj', texto: 'CNPJ e razão social da loja', ok: !!c.cnpj && !!c.razaoSocial, dica: 'Do cartão CNPJ da empresa.' },
    { chave: 'ie', texto: 'Inscrição estadual (SP)', ok: !!c.inscricaoEstadual, dica: 'Contador informa; precisa estar habilitada para NFC-e na SEFAZ-SP.' },
    { chave: 'csc', texto: 'CSC (código de segurança do contribuinte)', ok: !!c.cscId && s.cscConfigurado, dica: 'Gerado no site da SEFAZ-SP; o identificador vai aqui e o código no servidor (FISCAL_CSC).' },
    { chave: 'certificado', texto: 'Certificado digital A1', ok: s.certificadoConfigurado, dica: 'Comprado numa certificadora; fica no servidor ou no provedor, nunca no banco.' },
    { chave: 'produtos', texto: 'NCM, CFOP e CSOSN/CST dos produtos', ok: s.produtosSemDadosFiscais === 0, dica: `Contador define por categoria ou produto (${s.produtosSemDadosFiscais} produto(s) incompleto(s)).` },
    { chave: 'emissor', texto: 'Provedor de emissão contratado', ok: !s.emissorSimulado, dica: 'Escolher Focus NFe, PlugNotas ou NFE.io e configurar FISCAL_EMISSOR no servidor.' },
    { chave: 'ambiente', texto: 'Ambiente homologação ou produção', ok: c.ambiente !== 'TESTE', dica: 'Primeiro homologação (testes na SEFAZ), depois produção.' },
  ];
}

export function prontoParaEmitirDeVerdade(s: SituacaoFiscal): boolean {
  return checklistFiscal(s).every((i) => i.ok);
}

// ---------------------------------------------------------------- quais vendas podem emitir

export interface VendaParaEmissao {
  status: 'CONCLUIDA' | 'CANCELADA' | string;
  totalCentavos: Centavos;
  quantidadeItens: number;
}

export interface NotaDaVenda {
  status: StatusNota;
  ambiente: AmbienteFiscal;
  numero: number;
}

/** null = pode emitir; senão o motivo. Só olha as notas do mesmo ambiente (nota de teste não impede a de verdade). */
export function motivoNaoPodeEmitir(venda: VendaParaEmissao, notas: readonly NotaDaVenda[], ambiente: AmbienteFiscal): string | null {
  if (venda.status !== 'CONCLUIDA') return 'venda cancelada não emite nota';
  if (venda.totalCentavos <= 0) return 'venda sem valor não emite nota';
  if (venda.quantidadeItens === 0) return 'venda sem itens não emite nota';
  if (venda.quantidadeItens > MAXIMO_ITENS_NOTA) return `a NFC-e aceita no máximo ${MAXIMO_ITENS_NOTA} itens`;
  const emitida = notas.find((n) => n.ambiente === ambiente && (n.status === 'AUTORIZADA' || n.status === 'CONTINGENCIA'));
  if (emitida) return `esta venda já tem nota emitida (nº ${emitida.numero})`;
  return null;
}

export function exigirPodeEmitir(venda: VendaParaEmissao, notas: readonly NotaDaVenda[], ambiente: AmbienteFiscal): void {
  const m = motivoNaoPodeEmitir(venda, notas, ambiente);
  if (m) throw new ErroValorInvalido(m);
}

// ---------------------------------------------------------------- pedido de nota

/** Rateia o desconto da venda entre os itens, proporcional ao valor (maiores restos; soma exata). */
export function ratearDesconto(valores: readonly Centavos[], desconto: Centavos): Centavos[] {
  const soma = valores.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(desconto) || desconto < 0) throw new ErroValorInvalido('desconto deve ser inteiro e não negativo');
  if (desconto > soma) throw new ErroValorInvalido('desconto maior que o valor dos itens');
  if (desconto === 0 || soma === 0) return valores.map(() => 0);
  const partes = valores.map((v, i) => {
    const bruto = v * desconto;
    return { i, base: Math.floor(bruto / soma), resto: bruto % soma };
  });
  let faltam = desconto - partes.reduce((a, p) => a + p.base, 0);
  const ordem = [...partes].sort((a, b) => b.resto - a.resto || a.i - b.i);
  for (const p of ordem) {
    if (faltam <= 0) break;
    p.base += 1;
    faltam -= 1;
  }
  return partes.map((p) => p.base);
}

export interface ItemVendaParaNota {
  produtoId: string;
  codigoCurto: number | null;
  nome: string;
  unidade: string;
  quantidadeMilesimos: Milesimos;
  precoUnitarioCentavos: Centavos;
  subtotalCentavos: Centavos;
  fiscal: DadosFiscais;
}

export interface PagamentoVendaParaNota {
  forma: FormaPagamento;
  valorCentavos: Centavos;
  recebidoCentavos?: Centavos | null;
}

export interface VendaParaNota extends VendaParaEmissao {
  id: string;
  descontoCentavos: Centavos;
  itens: readonly ItemVendaParaNota[];
  pagamentos: readonly PagamentoVendaParaNota[];
}

export interface ItemNota {
  /** nItem: 1, 2, 3… */
  numero: number;
  codigo: string;
  descricao: string;
  ncm: string | null;
  cfop: string | null;
  situacaoTributaria: string | null;
  origem: number | null;
  unidadeComercial: string;
  quantidadeMilesimos: Milesimos;
  /** qCom no formato do XML ("1.3500"). */
  quantidadeComercial: string;
  valorUnitarioCentavos: Centavos;
  /** vProd = valor do item antes do desconto (já arredondado como na venda). */
  valorBrutoCentavos: Centavos;
  descontoCentavos: Centavos;
  valorLiquidoCentavos: Centavos;
}

export interface PagamentoNota {
  tPag: string;
  forma: FormaPagamento;
  /** vPag: no dinheiro é o valor ENTREGUE (o troco sai em vTroco). */
  valorCentavos: Centavos;
  /** Cartão sem integração com a maquininha (tpIntegra = 2). PROVISÓRIO: Q-FIS-05. */
  cartaoNaoIntegrado: boolean;
}

export interface PedidoNota {
  vendaId: string;
  consumidor: DocumentoConsumidor | null;
  itens: ItemNota[];
  pagamentos: PagamentoNota[];
  totalProdutosCentavos: Centavos;
  descontoCentavos: Centavos;
  totalCentavos: Centavos;
  trocoCentavos: Centavos;
  /** Itens sem dados fiscais completos (emissor real recusa; o de teste só avisa). */
  pendencias: { numero: number; descricao: string; faltando: string[] }[];
}

/** Monta o "pedido de nota" (o que vai para o emissor) a partir da venda. Não inventa código fiscal. */
export function montarPedidoNota(venda: VendaParaNota, consumidor: DocumentoConsumidor | null, crt: Crt | null): PedidoNota {
  if (venda.itens.length !== venda.quantidadeItens) throw new ErroValorInvalido('itens da venda incompletos');
  const totalProdutos = venda.itens.reduce((s, i) => s + i.subtotalCentavos, 0);
  if (totalProdutos - venda.descontoCentavos !== venda.totalCentavos) {
    throw new ErroValorInvalido('total da venda não confere com os itens e o desconto');
  }
  const descontos = ratearDesconto(
    venda.itens.map((i) => i.subtotalCentavos),
    venda.descontoCentavos,
  );
  const itens: ItemNota[] = venda.itens.map((i, n) => ({
    numero: n + 1,
    codigo: i.codigoCurto === null ? i.produtoId.slice(0, 60) : String(i.codigoCurto),
    descricao: i.nome.trim().slice(0, 120),
    ncm: i.fiscal.ncm,
    cfop: i.fiscal.cfop,
    situacaoTributaria: i.fiscal.situacaoTributaria,
    origem: i.fiscal.origem,
    unidadeComercial: unidadeComercial(i.unidade),
    quantidadeMilesimos: i.quantidadeMilesimos,
    quantidadeComercial: quantidadeComercial(i.quantidadeMilesimos),
    valorUnitarioCentavos: i.precoUnitarioCentavos,
    valorBrutoCentavos: i.subtotalCentavos,
    descontoCentavos: descontos[n]!,
    valorLiquidoCentavos: i.subtotalCentavos - descontos[n]!,
  }));
  const pagamentos: PagamentoNota[] = venda.pagamentos.map((p) => ({
    tPag: TPAG[p.forma],
    forma: p.forma,
    valorCentavos: p.forma === 'DINHEIRO' && p.recebidoCentavos != null ? p.recebidoCentavos : p.valorCentavos,
    cartaoNaoIntegrado: p.forma === 'CARTAO_CREDITO' || p.forma === 'CARTAO_DEBITO',
  }));
  const pago = pagamentos.reduce((s, p) => s + p.valorCentavos, 0);
  const troco = pago - venda.totalCentavos;
  if (troco < 0) throw new ErroValorInvalido('pagamentos da venda não cobrem o total');
  return {
    vendaId: venda.id,
    consumidor,
    itens,
    pagamentos,
    totalProdutosCentavos: totalProdutos,
    descontoCentavos: venda.descontoCentavos,
    totalCentavos: venda.totalCentavos,
    trocoCentavos: troco,
    pendencias: itens
      .map((i) => ({
        numero: i.numero,
        descricao: i.descricao,
        faltando: faltandoDadosFiscais({ ncm: i.ncm, cfop: i.cfop, situacaoTributaria: i.situacaoTributaria, origem: i.origem }, crt),
      }))
      .filter((p) => p.faltando.length > 0),
  };
}

// ---------------------------------------------------------------- chave de acesso

/** Dígito verificador da chave de acesso (módulo 11, pesos 2 a 9 da direita para a esquerda). */
export function digitoChaveAcesso(chave43: string): number {
  if (!/^[0-9A-Z]{43}$/.test(chave43)) throw new ErroValorInvalido('chave de acesso sem o dígito deve ter 43 caracteres');
  let soma = 0;
  let peso = 2;
  for (let i = 42; i >= 0; i--) {
    soma += (chave43.charCodeAt(i) - 48) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const r = soma % 11;
  return r < 2 ? 0 : 11 - r;
}

export interface PartesChave {
  /** Código IBGE da UF (SP = 35). */
  uf: string;
  /** AAMM da emissão. */
  anoMes: string;
  cnpj: string;
  modelo: '65';
  serie: number;
  numero: number;
  /** 1 = normal; 9 = contingência offline da NFC-e. */
  tipoEmissao: 1 | 9;
  /** cNF: 8 dígitos aleatórios. */
  codigoNumerico: string;
}

export function montarChaveAcesso(p: PartesChave): string {
  const base =
    p.uf.padStart(2, '0') +
    p.anoMes +
    p.cnpj.toUpperCase().padStart(14, '0') +
    p.modelo +
    String(p.serie).padStart(3, '0') +
    String(p.numero).padStart(9, '0') +
    String(p.tipoEmissao) +
    p.codigoNumerico.padStart(8, '0');
  return base + String(digitoChaveAcesso(base));
}

export function chaveAcessoValida(chave: string): boolean {
  return /^[0-9A-Z]{44}$/.test(chave) && digitoChaveAcesso(chave.slice(0, 43)) === Number(chave[43]);
}

/** "3526 1200 …" (grupos de 4, como no DANFE). */
export function formatarChaveAcesso(chave: string): string {
  return chave.replace(/(.{4})(?=.)/g, '$1 ');
}

// ---------------------------------------------------------------- cancelamento

/** A SEFAZ exige justificativa de 15 a 255 caracteres. */
export function validarJustificativaCancelamento(texto: string): string {
  const t = texto.trim().replace(/\s+/g, ' ');
  if (t.length < 15) throw new ErroValorInvalido('a justificativa do cancelamento precisa de pelo menos 15 caracteres');
  if (t.length > 255) throw new ErroValorInvalido('a justificativa do cancelamento pode ter no máximo 255 caracteres');
  return t;
}

/**
 * Prazo para cancelar a NFC-e depois de autorizada. PROVISÓRIO: Q-FIS-06 — a SEFAZ-SP aceita até 30 minutos; depois
 * disso o caminho muda (cancelamento por substituição/extemporâneo) e o contador orienta. Só avisa; quem recusa é a SEFAZ.
 */
export const PRAZO_CANCELAMENTO_MINUTOS = 30;

export function cancelamentoForaDoPrazo(autorizadaEm: Date | string, agora: Date = new Date()): boolean {
  const t = typeof autorizadaEm === 'string' ? Date.parse(autorizadaEm) : autorizadaEm.getTime();
  return agora.getTime() - t > PRAZO_CANCELAMENTO_MINUTOS * 60_000;
}

export function podeCancelarNota(status: StatusNota): boolean {
  return status === 'AUTORIZADA';
}

/** Mês 'AAAA-MM' da exportação para o contador. */
export function validarMes(mes: string): { de: string; ate: string } {
  const m = /^(\d{4})-(\d{2})$/.exec(mes);
  const ano = Number(m?.[1]);
  const numMes = Number(m?.[2]);
  if (!m || numMes < 1 || numMes > 12 || ano < 2000) throw new ErroValorInvalido('mês inválido: use AAAA-MM');
  const ultimo = new Date(Date.UTC(ano, numMes, 0)).getUTCDate();
  return { de: `${mes}-01`, ate: `${mes}-${String(ultimo).padStart(2, '0')}` };
}
