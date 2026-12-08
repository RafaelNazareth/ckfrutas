/**
 * Impressão direta na **Elgin i9** (térmica 80 mm, guilhotina, ESC/POS; doc 26). Lógica pura: monta os bytes.
 *
 * Comandos ESC/POS usados (padrão Epson, que a i9 segue):
 *   ESC @        iniciar (limpa formatação)
 *   ESC t n      página de código (2 = PC850, tem todos os acentos do português; 0 = PC437, sem acentos)
 *   ESC a n      alinhamento (0 esquerda, 1 centro)
 *   ESC E n      negrito
 *   GS ! n       tamanho (0x11 = largura e altura duplas → metade das colunas)
 *   ESC d n      avança n linhas
 *   GS V 66 0    avança até a guilhotina e corta (corte parcial da i9)
 *   ESC p 0 t1 t2  pulso na saída da gaveta (conector RJ da impressora)
 *   GS ( k …     QR Code nativo (modelo 2, correção M): guardar os dados e imprimir (DANFE NFC-e, doc 31)
 * Bobina de 80 mm, fonte A 12×24: 48 colunas (área de 72 mm, 576 pontos). 42 e 32 para outras bobinas/fontes.
 */
import { formatarDataHora, formatarDinheiro } from '../../../formatos.ts';
import { NOME_EMPRESA } from '../../../marca.ts';
import type { Comprovante } from '../comprovante.ts';
import type { Danfe } from '../../fiscal/danfe.ts';
import { plural } from '../fechamento.ts';
import { ROTULO_MOVIMENTO, linhasConferencia, linhasGaveta, situacaoDiferenca, type SessaoCaixa } from '../movimentosCaixa.ts';

export type Acentos = 'PC850' | 'SEM_ACENTO';

export interface OpcoesBobina {
  colunas: number;
  acentos: Acentos;
  cortar: boolean;
}

export const INICIAR = [0x1b, 0x40] as const;
export const CORTAR = [0x1d, 0x56, 0x42, 0x00] as const;
/** Pino 2, 50 ms ligado (0x19 × 2 ms), 500 ms desligado (0xfa × 2 ms). */
export const GAVETA = [0x1b, 0x70, 0x00, 0x19, 0xfa] as const;
const LF = 0x0a;

/** Bytes 0x80–0xFF da PC850 (gerado com Python: bytes(range(128, 256)).decode('cp850')). */
const PC850_ALTA =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ ';
const MAPA_PC850 = new Map<string, number>(Array.from(PC850_ALTA, (c, i) => [c, 0x80 + i]));

function semAcento(c: string): string {
  return c.normalize('NFD').replace(/\p{M}/gu, '');
}

/** Texto → bytes da bobina. Nunca solta byte de controle (< 0x20) no meio do texto: vira "?". */
export function codificar(texto: string, acentos: Acentos): number[] {
  const saida: number[] = [];
  for (const bruto of texto.replace(/[  ]/g, ' ')) {
    const cod = bruto.codePointAt(0)!;
    if (cod >= 0x20 && cod < 0x7f) {
      saida.push(cod);
      continue;
    }
    if (acentos === 'PC850' && MAPA_PC850.has(bruto)) {
      saida.push(MAPA_PC850.get(bruto)!);
      continue;
    }
    const simples = semAcento(bruto);
    const c = simples.codePointAt(0) ?? 0;
    saida.push(simples.length === 1 && c >= 0x20 && c < 0x7f ? c : 0x3f);
  }
  return saida;
}

/** Quebra em linhas de até `largura` colunas, pelas palavras (palavra maior que a linha é cortada). */
export function quebrar(texto: string, largura: number): string[] {
  const linhas: string[] = [];
  let atual = '';
  for (const palavra of texto.replace(/[  ]/g, ' ').split(/\s+/).filter(Boolean)) {
    let p = palavra;
    while (p.length > largura) {
      if (atual) linhas.push(atual);
      atual = '';
      linhas.push(p.slice(0, largura));
      p = p.slice(largura);
    }
    if (!p) continue;
    if (!atual) atual = p;
    else if (atual.length + 1 + p.length <= largura) atual += ' ' + p;
    else {
      linhas.push(atual);
      atual = p;
    }
  }
  if (atual || linhas.length === 0) linhas.push(atual);
  return linhas;
}

/** Texto à esquerda e valor encostado à direita; texto comprido quebra e o valor fica na última linha. */
export function par(esquerda: string, direita: string, largura: number): string[] {
  const dir = direita.replace(/[  ]/g, ' ');
  const linhas = quebrar(esquerda, largura);
  const ultima = linhas.at(-1)!;
  if (ultima.length + 1 + dir.length <= largura) {
    linhas[linhas.length - 1] = ultima + ' '.repeat(largura - ultima.length - dir.length) + dir;
  } else {
    linhas.push(' '.repeat(Math.max(0, largura - dir.length)) + dir.slice(0, largura));
  }
  return linhas;
}

interface Estilo {
  negrito?: boolean;
  /** Largura e altura duplas (metade das colunas). */
  grande?: boolean;
}

type Linha = { texto: string; centro: boolean } & Estilo;
type ItemBobina = Linha | { qr: string };

/**
 * QR Code nativo ESC/POS (GS ( k, padrão Epson que a i9 segue): modelo 2, módulo de `tamanho` pontos, correção M.
 * PENDENTE (doc 26/31): conferir na i9 da loja; se não sair, trocar por imagem rasterizada (GS v 0).
 */
export function comandosQr(texto: string, tamanho = 5): number[] {
  const dados = codificar(texto, 'SEM_ACENTO');
  const n = dados.length + 3;
  return [
    0x1d, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0x00, // modelo 2
    0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x43, tamanho, // tamanho do módulo
    0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31, // correção de erro M
    0x1d, 0x28, 0x6b, n & 0xff, (n >> 8) & 0xff, 0x31, 0x50, 0x30, ...dados, // guarda os dados
    0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30, // imprime
  ];
}

/** Documento para a bobina. `linhas()` serve para conferir (testes); `bytes()` vai para a impressora. */
export class Bobina {
  private readonly itens: ItemBobina[] = [];
  constructor(readonly o: OpcoesBobina) {}

  private largura(e: Estilo) {
    return e.grande ? Math.floor(this.o.colunas / 2) : this.o.colunas;
  }

  centro(texto: string, e: Estilo = {}): this {
    for (const t of quebrar(texto, this.largura(e))) this.itens.push({ texto: t, centro: true, ...e });
    return this;
  }
  esquerda(texto: string, e: Estilo = {}): this {
    for (const t of quebrar(texto, this.largura(e))) this.itens.push({ texto: t, centro: false, ...e });
    return this;
  }
  par(esquerda: string, direita: string, e: Estilo = {}): this {
    for (const t of par(esquerda, direita, this.largura(e))) this.itens.push({ texto: t, centro: false, ...e });
    return this;
  }
  traco(): this {
    this.itens.push({ texto: '-'.repeat(this.o.colunas), centro: false });
    return this;
  }
  /** QR Code centralizado (nas `linhas()` aparece como "[QR] texto"). */
  qr(texto: string): this {
    this.itens.push({ qr: texto });
    return this;
  }
  espaco(n = 1): this {
    for (let i = 0; i < n; i++) this.itens.push({ texto: '', centro: false });
    return this;
  }

  linhas(): string[] {
    return this.itens.map((l) => ('qr' in l ? `[QR] ${l.qr}` : l.texto));
  }

  bytes(): Uint8Array {
    const b: number[] = [...INICIAR, 0x1b, 0x74, this.o.acentos === 'PC850' ? 2 : 0];
    for (const l of this.itens) {
      if ('qr' in l) {
        b.push(0x1b, 0x61, 1, ...comandosQr(l.qr), LF);
        continue;
      }
      b.push(0x1b, 0x61, l.centro ? 1 : 0, 0x1b, 0x45, l.negrito ? 1 : 0, 0x1d, 0x21, l.grande ? 0x11 : 0x00);
      b.push(...codificar(l.texto, this.o.acentos), LF);
    }
    b.push(0x1b, 0x61, 0, 0x1b, 0x45, 0, 0x1d, 0x21, 0);
    // Sem guilhotina, avança mais para dar para rasgar sem perder a última linha.
    b.push(0x1b, 0x64, this.o.cortar ? 3 : 6);
    if (this.o.cortar) b.push(...CORTAR);
    return new Uint8Array(b);
  }
}

const R = (centavos: number) => formatarDinheiro(centavos);

/** Comprovante da venda (mesmo conteúdo do ImpressaoComprovante.tsx, em texto de bobina). */
export function bobinaDoComprovante(c: Comprovante, o: OpcoesBobina, via?: string): Bobina {
  const b = new Bobina(o);
  b.centro(c.empresa, { negrito: true, grande: true });
  b.centro('Comprovante de venda - não é documento fiscal');
  if (via) b.centro(via, { negrito: true });
  b.espaco();
  b.par(`Venda nº ${c.numero}`, formatarDataHora(c.quando));
  b.esquerda(`Operador: ${c.operador}`);
  if (c.cliente) b.esquerda(`Cliente: ${c.cliente}`, { negrito: true });
  b.traco();
  for (const l of c.linhas) {
    b.esquerda(l.nome, { negrito: true });
    b.par(`  ${l.conta}`, R(l.valorCentavos));
  }
  b.traco();
  if (c.descontoCentavos > 0) {
    b.par('Subtotal', R(c.subtotalCentavos));
    b.par('Desconto', `- ${R(c.descontoCentavos)}`);
  }
  b.par('TOTAL', R(c.totalCentavos), { negrito: true, grande: true });
  for (const p of c.pagamentos) b.par(p.recebidoCentavos != null ? `${p.rotulo} recebido` : p.rotulo, R(p.recebidoCentavos ?? p.valorCentavos));
  if (c.trocoCentavos > 0) b.par('Troco', R(c.trocoCentavos), { negrito: true });
  if (c.fiado) {
    b.espaco();
    b.centro('Anotado no fiado.');
    b.espaco(2);
    b.centro('_'.repeat(Math.min(34, o.colunas)));
    b.centro('Assinatura do cliente');
  }
  b.espaco();
  b.centro('Obrigado pela preferência!');
  return b;
}

/** DANFE NFC-e simplificado (mesmo conteúdo da FolhaDanfe.tsx, em texto de bobina). */
export function bobinaDoDanfe(d: Danfe, o: OpcoesBobina): Bobina {
  const b = new Bobina(o);
  if (d.aviso) b.centro(d.aviso, { negrito: true });
  if (d.cancelada) b.centro('NOTA CANCELADA', { negrito: true });
  d.emitente.forEach((l, i) => b.centro(l, { negrito: i === 0 }));
  b.centro(d.titulo);
  b.traco();
  for (const i of d.itens) {
    b.esquerda(i.descricao, { negrito: true });
    b.par(`  ${i.detalhe}`, R(i.valorCentavos));
  }
  b.traco();
  b.par('Qtde. total de itens', String(d.quantidadeItens));
  b.par('Valor total', R(d.totalProdutosCentavos));
  if (d.descontoCentavos > 0) b.par('Desconto', `- ${R(d.descontoCentavos)}`);
  b.par('Valor a pagar', R(d.totalCentavos), { negrito: true });
  b.par('Forma de pagamento', 'Valor pago');
  for (const p of d.pagamentos) b.par(p.rotulo, R(p.valorCentavos));
  if (d.trocoCentavos > 0) b.par('Troco', R(d.trocoCentavos));
  b.traco();
  b.centro(d.consulta);
  b.centro(d.chave);
  b.traco();
  b.centro(d.consumidor);
  b.centro(d.identificacao);
  if (d.protocolo) b.centro(d.protocolo);
  if (d.qrCode) b.qr(d.qrCode);
  if (d.aviso) b.centro(d.aviso, { negrito: true });
  return b;
}

/** Página de teste: régua das colunas, acentos, negrito e letra grande (para conferir a configuração). */
export function bobinaDeTeste(o: OpcoesBobina): Bobina {
  const regua = Array.from({ length: o.colunas }, (_, i) => String((i + 1) % 10)).join('');
  return new Bobina(o)
    .centro('TESTE DE IMPRESSÃO', { negrito: true, grande: true })
    .centro('Caixa CK Frutas · Elgin i9')
    .traco()
    .esquerda(regua)
    .esquerda(`Colunas: ${o.colunas} (a régua acima deve caber numa linha)`)
    .esquerda(`Acentos: ${o.acentos === 'PC850' ? 'página PC850' : 'sem acentos'}`)
    .esquerda('ÁÉÍÓÚ ÂÊÔ ÃÕ Ç  áéíóú âêô ãõ ç  nº 1,5 kg × 2')
    .esquerda('Texto em negrito', { negrito: true })
    .par('Valor à direita', R(12345))
    .par('GRANDE', R(2761), { grande: true })
    .traco()
    .centro(o.cortar ? 'O papel deve ser cortado logo abaixo.' : 'Sem guilhotina: rasgue o papel.');
}

/** Folha do fechamento de caixa (mesmo conteúdo da FolhaFechamento em JanelaFecharCaixa.tsx). */
export function bobinaDoFechamento(s: SessaoCaixa, o: OpcoesBobina): Bobina {
  const esperado = s.esperadoCentavos ?? s.resumo.gaveta.esperadoCentavos;
  const dif = situacaoDiferenca(s.contadoCentavos, esperado);
  const b = new Bobina(o);
  b.centro(NOME_EMPRESA, { negrito: true, grande: true });
  b.centro('Fechamento de caixa - não é documento fiscal');
  b.espaco();
  b.esquerda(`Aberto: ${formatarDataHora(s.abertaEm)} · ${s.abertaPorNome}`);
  b.esquerda(`Fechado: ${formatarDataHora(s.fechadaEm)} · ${s.fechadaPorNome ?? ''}`);
  b.par(plural(s.resumo.quantidadeVendas, 'venda'), R(s.resumo.totalVendasCentavos));
  b.traco();
  for (const l of linhasGaveta({ ...s.resumo.gaveta, esperadoCentavos: esperado })) {
    b.par(`${l.sinal ? `${l.sinal} ` : ''}${l.rotulo}`, R(l.valorCentavos), { negrito: l.sinal === '=' });
  }
  b.par('Contado', R(s.contadoCentavos ?? 0));
  if (dif) b.centro(dif.texto, { negrito: true, grande: true });
  if (s.movimentos.length > 0) {
    b.traco();
    for (const m of s.movimentos) b.par(`${ROTULO_MOVIMENTO[m.tipo]}${m.motivo ? ` · ${m.motivo}` : ''}`, R(m.valorCentavos));
  }
  b.traco();
  for (const l of linhasConferencia(s.resumo)) b.par(l.rotulo, R(l.valorCentavos));
  if (s.observacao) b.esquerda(`Obs.: ${s.observacao}`);
  b.espaco(2);
  b.centro('_'.repeat(Math.min(34, o.colunas)));
  b.centro('Conferido por');
  return b;
}
