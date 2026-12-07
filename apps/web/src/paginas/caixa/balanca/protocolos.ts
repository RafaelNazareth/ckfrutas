/**
 * Protocolos de balança (doc 18 §18.1 e §18.4, etapa C). Lógica pura: sem React, sem navegador, sem relógio.
 * Entrada: bytes que chegaram da porta serial. Saída: peso em MILÉSIMOS de kg (inteiro) ou um estado.
 *
 * O modelo da balança da cliente ainda NÃO é conhecido (Q-004b / Q-042: aguardando foto). Por isso o caixa deixa o
 * protocolo escolhível na configuração, e a janela "Testar leitura" mostra os bytes crus em hexadecimal.
 *
 * Fontes (consultadas em 12/11/2026):
 *  - ACBr (projeto aberto brasileiro de automação comercial, usado por muitos PDVs), github.com/frones/ACBr,
 *    pasta Fontes/ACBrSerial:
 *    · ACBrBALClass.pas  — pedido padrão de peso = 1 byte ENQ (0x05); espera ~200 ms; tempo limite 3 s.
 *    · ACBrBALToledo.pas — Toledo Prix: "Protocolo B = [ENQ] → [STX][PPPPP][ETX]", "Protocolo C = [STX][PESO][CR]";
 *      [STX][IIIII][ETX] = instável, [NNNNN] = negativo, [SSSSS] = sobrecarga. Sem vírgula o peso é inteiro com
 *      3 casas (÷1000). Protocolo P03 = [STX][SWA][SWB][SWC][IIIIII peso][TTTTTT tara][CR][CS], com casas decimais
 *      nos bits 0–2 do SWA (101 = 3 casas, 100 = 2 casas).
 *    · ACBrBALFilizola.pas — STX até ETX (ou CR no modelo C&F C6MT); com vírgula/ponto = kg; inteiro = ÷1000;
 *      resposta com mais de 10 caracteres: só os 6 primeiros são o peso; I/N/S iguais à Toledo.
 *    · ACBrBALUrano.pas — resposta em texto, ex. "PESO: 5,10kg"; o peso fica depois dos dois-pontos, antes de "kg".
 *  - Mettler Toledo, "Standard Continuous Output" (manuais dos indicadores 8142/IND560, mesmo formato do P03):
 *    SWB bit 1 = negativo, bit 2 = fora da faixa (sobrecarga), bit 3 = em movimento.
 *  - Indicadores genéricos/importados (A&D, Elgin DP e similares): linha de texto "ST,GS,+001.235kg" — ST estável,
 *    US instável, OL sobrecarga; GS bruto, NT líquido.
 *  - Toledo, catálogo Prix 3 Fit / Prix 4 Uno / Prix 8217 e fórum ACBr: o modelo Prix 4 Uno NÃO envia peso.
 * Velocidade (2400/4800/9600), bits e paridade variam por modelo e configuração da balança: conferir no manual.
 */

export const ENQ = 0x05;
export const STX = 0x02;
export const ETX = 0x03;
const CR = 0x0d;
const LF = 0x0a;

export type ProtocoloBalanca = 'TOLEDO' | 'TOLEDO_P03' | 'FILIZOLA' | 'TEXTO';

export const PROTOCOLOS: { id: ProtocoloBalanca; nome: string; detalhe: string }[] = [
  {
    id: 'TOLEDO',
    nome: 'Toledo (8217 P05A/P05B/P07, Prix)',
    detalhe: 'Pede com ENQ, responde STX + peso + ETX (ex.: 01235, " 01.235", "+001,235"). É o da balança 8217 da loja.',
  },
  { id: 'TOLEDO_P03', nome: 'Toledo P03 (contínuo)', detalhe: 'Envia sozinho STX + status + peso + tara + CR' },
  { id: 'FILIZOLA', nome: 'Filizola', detalhe: 'Pede com ENQ, responde STX + peso + ETX' },
  { id: 'TEXTO', nome: 'Urano, Elgin e genérico (texto)', detalhe: 'Linha de texto com o peso, ex.: "1,235 kg" ou "ST,GS,+001.235kg"' },
];

/** O que a balança disse em UM quadro. */
export type Leitura =
  /** `instavel`: a própria balança avisou que o prato ainda está mexendo (P03, "US,…"). */
  | { tipo: 'PESO'; milesimos: number; instavel: boolean }
  | { tipo: 'INSTAVEL' }
  | { tipo: 'NEGATIVO' }
  | { tipo: 'SOBRECARGA' }
  | { tipo: 'ERRO'; motivo: string };

export interface OpcoesDecodificacao {
  /** Casas decimais do peso inteiro (sem vírgula). Padrão 3 (01235 = 1,235 kg). */
  casasDecimais?: number;
}

/** Bytes que pedem o peso (null = a balança manda sozinha, modo contínuo). */
export function pedidoDoProtocolo(p: ProtocoloBalanca): Uint8Array | null {
  return p === 'TOLEDO_P03' ? null : new Uint8Array([ENQ]);
}

const LIMITE_RESTO = 256;

/**
 * Separa os quadros completos do que chegou; o pedaço incompleto volta em `resto` (junte com os próximos bytes).
 * Toledo/Filizola: STX … ETX ou CR. P03: STX … CR. Texto: linhas por CR/LF.
 */
export function extrairQuadros(dados: Uint8Array, protocolo: ProtocoloBalanca): { quadros: Uint8Array[]; resto: Uint8Array } {
  const quadros: Uint8Array[] = [];
  let inicio = 0;
  if (protocolo === 'TEXTO') {
    for (let i = 0; i < dados.length; i++) {
      if (dados[i] === CR || dados[i] === LF) {
        if (i > inicio) quadros.push(dados.slice(inicio, i));
        inicio = i + 1;
      }
    }
    return { quadros, resto: limitar(dados.slice(inicio)) };
  }
  const fimAceito = (byte: number) => byte === CR || (protocolo !== 'TOLEDO_P03' && byte === ETX);
  for (;;) {
    const ini = dados.indexOf(STX, inicio);
    if (ini < 0) return { quadros, resto: new Uint8Array(0) }; // nada útil: lixo descartado
    let fim = -1;
    for (let i = ini + 1; i < dados.length; i++) {
      if (dados[i] === STX) {
        // novo STX antes do fim: o quadro anterior veio quebrado
        fim = -2;
        inicio = i;
        break;
      }
      if (fimAceito(dados[i]!)) {
        fim = i;
        break;
      }
    }
    if (fim === -2) continue;
    if (fim < 0) return { quadros, resto: limitar(dados.slice(ini)) };
    quadros.push(dados.slice(ini, fim + 1));
    inicio = fim + 1;
  }
}

function limitar(b: Uint8Array): Uint8Array {
  return b.length > LIMITE_RESTO ? b.slice(b.length - LIMITE_RESTO) : b;
}

/** Decodifica um quadro completo (vindo de `extrairQuadros`). Nunca lança erro. */
export function decodificarQuadro(protocolo: ProtocoloBalanca, quadro: Uint8Array, opcoes: OpcoesDecodificacao = {}): Leitura {
  const casas = opcoes.casasDecimais ?? 3;
  switch (protocolo) {
    case 'TOLEDO':
      return decodificarCampoStx(miolo(quadro), casas, 'TOLEDO');
    case 'FILIZOLA':
      return decodificarCampoStx(miolo(quadro), casas, 'FILIZOLA');
    case 'TOLEDO_P03':
      return decodificarP03(quadro);
    case 'TEXTO':
      return decodificarTexto(paraTexto(quadro).replace(/[\x00-\x1f]/g, ' '), casas);
  }
}

/** Texto entre STX e ETX/CR, sem espaços nas pontas. */
function miolo(q: Uint8Array): string {
  const i = q[0] === STX ? 1 : 0;
  let f = q.length;
  if (f > i && (q[f - 1] === ETX || q[f - 1] === CR)) f--;
  return paraTexto(q.slice(i, f)).trim();
}

function paraTexto(q: Uint8Array): string {
  return String.fromCharCode(...q);
}

function decodificarCampoStx(bruto: string, casas: number, protocolo: 'TOLEDO' | 'FILIZOLA'): Leitura {
  // Toledo 8217 P05B/P07: sinal na frente (" 01.235", "-00.010", "+001,235", "+III,III").
  const sinal = /^[+-]/.exec(bruto)?.[0] ?? '';
  const campo = bruto.slice(sinal.length).trim();
  if (!campo) return { tipo: 'ERRO', motivo: 'Resposta vazia' };
  // Estados vêm com as letras repetidas, às vezes separadas pela vírgula/ponto do formato (P07: "III,III").
  const letras = campo.replace(/[.,]/g, '');
  if (/^I+$/i.test(letras)) return { tipo: 'INSTAVEL' };
  if (/^N+$/i.test(letras)) return { tipo: 'NEGATIVO' };
  if (/^S+$/i.test(letras)) return { tipo: 'SOBRECARGA' };
  // P07 "captura inicial de zero": a balança acabou de ligar e ainda não tem peso confiável.
  if (/^C+$/i.test(letras)) return { tipo: 'INSTAVEL' };
  const negativo = (l: Leitura): Leitura => (sinal === '-' && l.tipo === 'PESO' && l.milesimos > 0 ? { tipo: 'NEGATIVO' } : l);
  const comVirgula = /^(\d+)[.,](\d+)/.exec(campo);
  if (comVirgula) return negativo(pesoOk(kgTextoParaMilesimos(comVirgula[1]!, comVirgula[2]!)));
  if (sinal) {
    const inteiro = /^\d+/.exec(campo)?.[0];
    if (inteiro) return negativo(pesoOk(inteiroParaMilesimos(inteiro, casas)));
  }
  let digitos = /^\d+/.exec(campo)?.[0];
  if (!digitos) return { tipo: 'ERRO', motivo: `Resposta não reconhecida: "${campo}"` };
  // Resposta longa (peso + preço + total sem separador): o peso são os 6 primeiros (Filizola, ACBr).
  if (digitos.length > 6 && (protocolo === 'FILIZOLA' ? campo.length > 10 : true)) digitos = digitos.slice(0, 6);
  return pesoOk(inteiroParaMilesimos(digitos, casas));
}

function decodificarP03(q: Uint8Array): Leitura {
  // [STX][SWA][SWB][SWC][peso 6][tara 6][CR]
  if (q[0] !== STX || q.length < 11) return { tipo: 'ERRO', motivo: 'Quadro P03 incompleto' };
  const swa = q[1]!;
  const swb = q[2]!;
  const peso = paraTexto(q.slice(4, 10)).trim();
  if (!/^\d+$/.test(peso)) return { tipo: 'ERRO', motivo: `Peso P03 não reconhecido: "${peso}"` };
  if (swb & 0b0100) return { tipo: 'SOBRECARGA' };
  const codigoCasas = swa & 0b111;
  const casas = codigoCasas >= 3 ? codigoCasas - 2 : 0;
  const milesimos = inteiroParaMilesimos(peso, casas);
  if (swb & 0b0010 && milesimos > 0) return { tipo: 'NEGATIVO' };
  return { tipo: 'PESO', milesimos, instavel: Boolean(swb & 0b1000) };
}

function decodificarTexto(linha: string, casas: number): Leitura {
  const maiusc = linha.toUpperCase();
  const palavras = maiusc.split(/[^A-Z]+/).filter(Boolean);
  if (palavras.includes('OL') || /OVER|SOBRECARGA|\+\+\+/.test(maiusc)) return { tipo: 'SOBRECARGA' };
  const m = /([+-]?)\s*(\d+)(?:[.,](\d+))?\s*(KG|G)?/i.exec(linha);
  if (!m) return { tipo: 'ERRO', motivo: `Sem peso na linha: "${linha.trim()}"` };
  const [, sinal, inteiro, fracao, unidade] = m;
  let milesimos: number;
  if (unidade && unidade.toUpperCase() === 'G') milesimos = Number(inteiro); // gramas
  else if (fracao !== undefined) milesimos = kgTextoParaMilesimos(inteiro!, fracao);
  else milesimos = inteiroParaMilesimos(inteiro!, casas);
  if (sinal === '-' && milesimos > 0) return { tipo: 'NEGATIVO' };
  const instavel = palavras.includes('US') || palavras.includes('MO') || /INST/.test(maiusc);
  return pesoOk(milesimos, instavel);
}

function pesoOk(milesimos: number, instavel = false): Leitura {
  if (!Number.isSafeInteger(milesimos) || milesimos < 0) return { tipo: 'ERRO', motivo: 'Peso fora do esperado' };
  return { tipo: 'PESO', milesimos, instavel };
}

/** "1" + "235" → 1235; "5" + "1" → 5100; "0" + "12349" → 123 (arredonda). Sem ponto flutuante. */
function kgTextoParaMilesimos(inteiro: string, fracao: string): number {
  const f = (fracao + '0000').slice(0, 4);
  const decimos = Number(inteiro) * 10000 + Number(f);
  return Math.round(decimos / 10);
}

function inteiroParaMilesimos(digitos: string, casas: number): number {
  const n = Number(digitos);
  return casas <= 3 ? n * 10 ** (3 - casas) : Math.round(n / 10 ** (casas - 3));
}

// ---------- estabilidade ----------

/** Situação do peso depois de juntar as leituras (o que o caixa mostra). */
export type SituacaoPeso =
  | { tipo: 'ESTAVEL'; milesimos: number }
  | { tipo: 'ESTABILIZANDO'; milesimos: number }
  | { tipo: 'SEM_PESO' }
  | { tipo: 'INSTAVEL' }
  | { tipo: 'NEGATIVO' }
  | { tipo: 'SOBRECARGA' }
  | { tipo: 'ERRO'; motivo: string };

export interface EstadoEstabilidade {
  ultimo: number | null;
  repeticoes: number;
}

export const estabilidadeInicial = (): EstadoEstabilidade => ({ ultimo: null, repeticoes: 0 });

/**
 * Leitura estável = o MESMO valor em `n` leituras seguidas (n ≥ 1, configurável), sem a balança avisar movimento.
 * Qualquer outra coisa (instável, erro, valor diferente) recomeça a contagem.
 */
export function avaliarEstabilidade(
  estado: EstadoEstabilidade,
  leitura: Leitura,
  n: number,
): { estado: EstadoEstabilidade; situacao: SituacaoPeso } {
  if (leitura.tipo !== 'PESO') return { estado: estabilidadeInicial(), situacao: leitura };
  const { milesimos } = leitura;
  if (milesimos === 0) return { estado: { ultimo: 0, repeticoes: 0 }, situacao: { tipo: 'SEM_PESO' } };
  if (leitura.instavel) return { estado: { ultimo: milesimos, repeticoes: 0 }, situacao: { tipo: 'ESTABILIZANDO', milesimos } };
  const repeticoes = estado.ultimo === milesimos ? estado.repeticoes + 1 : 1;
  const novo = { ultimo: milesimos, repeticoes };
  return { estado: novo, situacao: repeticoes >= Math.max(1, n) ? { tipo: 'ESTAVEL', milesimos } : { tipo: 'ESTABILIZANDO', milesimos } };
}

// ---------- exibição dos bytes (Testar leitura) ----------

export function bytesParaHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}

const NOMES_CONTROLE: Record<number, string> = { 0x02: 'STX', 0x03: 'ETX', 0x05: 'ENQ', 0x06: 'ACK', 0x0d: 'CR', 0x0a: 'LF', 0x15: 'NAK' };

/** Texto legível: ASCII imprimível como está; controles por nome (<STX>); o resto em hexadecimal (<xFF>). */
export function bytesParaTextoVisivel(b: Uint8Array): string {
  return Array.from(b, (x) => {
    if (NOMES_CONTROLE[x]) return `<${NOMES_CONTROLE[x]}>`;
    if (x >= 0x20 && x < 0x7f) return String.fromCharCode(x);
    return `<x${x.toString(16).padStart(2, '0').toUpperCase()}>`;
  }).join('');
}
