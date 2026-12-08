import { ErroValorInvalido, type Centavos } from './dinheiro.ts';

/**
 * Pix pela CHAVE da loja (BR Code "estático" com valor), conforme o Manual de Padrões para Iniciação do Pix (BCB).
 * Uso: o site vende antes de o banco da loja estar integrado (doc 32, item B). O QR é de verdade e qualquer banco paga;
 * só a CONFIRMAÇÃO é manual (a loja vê o Pix no extrato e clica "confirmar recebimento" no painel).
 * Quando a cliente escolher o banco (doc 16 §16.16, item 1), a cobrança passa a ser criada na API Pix do banco e a
 * confirmação fica automática; este código continua servindo de reserva.
 */

export type TipoChavePix = 'CPF' | 'CNPJ' | 'TELEFONE' | 'EMAIL' | 'ALEATORIA';

/** CRC-16/CCITT-FALSE (polinômio 0x1021, início 0xFFFF), em 4 dígitos hexadecimais maiúsculos. */
export function crc16Pix(texto: string): string {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(texto)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function digitosVerificadoresOk(digitos: string, pesos: number[][]): boolean {
  if (/^(\d)\1*$/.test(digitos)) return false;
  const base = digitos.length - pesos.length;
  return pesos.every((p, n) => {
    const soma = p.reduce((s, peso, i) => s + peso * Number(digitos[i]), 0);
    const resto = soma % 11;
    const dv = resto < 2 ? 0 : 11 - resto;
    return dv === Number(digitos[base + n]);
  });
}

function cpfValido(d: string): boolean {
  return d.length === 11 && digitosVerificadoresOk(d, [
    [10, 9, 8, 7, 6, 5, 4, 3, 2],
    [11, 10, 9, 8, 7, 6, 5, 4, 3, 2],
  ]);
}

function cnpjValido(d: string): boolean {
  return d.length === 14 && digitosVerificadoresOk(d, [
    [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2],
    [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2],
  ]);
}

const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RE_ALEATORIA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Tipo da chave; null se não parecer chave Pix. Telefone escrito com "(" ou "+" nunca é lido como CPF. */
export function tipoChavePix(chave: string): TipoChavePix | null {
  const t = chave.trim();
  if (RE_ALEATORIA.test(t)) return 'ALEATORIA';
  if (t.includes('@')) return RE_EMAIL.test(t) && t.length <= 77 ? 'EMAIL' : null;
  if (!/^[\d\s().+/-]+$/.test(t)) return null;
  const d = t.replace(/\D/g, '');
  const pareceTelefone = /[(+]/.test(t);
  if (!pareceTelefone && cnpjValido(d)) return 'CNPJ';
  if (!pareceTelefone && cpfValido(d)) return 'CPF';
  const nacional = d.length >= 12 && d.startsWith('55') ? d.slice(2) : d;
  if (nacional.length === 10 || nacional.length === 11) return 'TELEFONE';
  return null;
}

/** Chave no formato que vai no BR Code (telefone com +55, e-mail minúsculo, CPF/CNPJ só dígitos). */
export function normalizarChavePix(chave: string): string {
  const tipo = tipoChavePix(chave);
  const t = chave.trim();
  switch (tipo) {
    case 'CPF':
    case 'CNPJ':
      return t.replace(/\D/g, '');
    case 'TELEFONE': {
      const d = t.replace(/\D/g, '');
      return `+55${d.length >= 12 && d.startsWith('55') ? d.slice(2) : d}`;
    }
    case 'EMAIL':
      return t.toLowerCase();
    case 'ALEATORIA':
      return t.toLowerCase();
    default:
      throw new ErroValorInvalido('chave Pix inválida: use CPF, CNPJ, telefone, e-mail ou chave aleatória');
  }
}

/** Só letras, números e espaço, sem acento, cortado no limite (o padrão EMV aceita só ASCII). */
function textoEmv(texto: string, limite: number): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limite)
    .trim();
}

function campo(id: string, valor: string): string {
  if (valor.length > 99) throw new ErroValorInvalido(`campo ${id} do Pix grande demais`);
  return `${id}${String(valor.length).padStart(2, '0')}${valor}`;
}

export interface DadosBrCodePix {
  chave: string;
  nomeRecebedor: string;
  cidade: string;
  /** Ausente = o pagador digita o valor. */
  valorCentavos?: Centavos;
  /** Identificador (até 25 letras/números). Padrão "***" (sem identificador). */
  txid?: string;
}

/**
 * Monta o "Pix copia e cola" (o mesmo texto vira o QR). A chave vai como recebida (normalizar antes de gravar,
 * com normalizarChavePix); nome e cidade perdem acentos e símbolos.
 */
export function gerarBrCodePix(d: DadosBrCodePix): string {
  const chave = d.chave.trim();
  if (!chave) throw new ErroValorInvalido('a loja ainda não cadastrou a chave Pix');
  if (d.valorCentavos !== undefined && (!Number.isInteger(d.valorCentavos) || d.valorCentavos <= 0)) {
    throw new ErroValorInvalido('valor do Pix inválido');
  }
  const nome = textoEmv(d.nomeRecebedor, 25);
  const cidade = textoEmv(d.cidade, 15);
  if (!nome) throw new ErroValorInvalido('informe o nome de quem recebe o Pix');
  if (!cidade) throw new ErroValorInvalido('informe a cidade da loja');
  const txid = d.txid ? d.txid.replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***' : '***';

  const contaPix = campo('00', 'br.gov.bcb.pix') + campo('01', chave);
  const corpo =
    campo('00', '01') +
    campo('26', contaPix) +
    campo('52', '0000') +
    campo('53', '986') +
    (d.valorCentavos !== undefined ? campo('54', (d.valorCentavos / 100).toFixed(2)) : '') +
    campo('58', 'BR') +
    campo('59', nome) +
    campo('60', cidade) +
    campo('62', campo('05', txid)) +
    '6304';
  return corpo + crc16Pix(corpo);
}

/** txid do pedido do site: aparece no extrato do banco e ajuda a loja a achar o Pix certo. */
export function txidDoPedido(numero: number): string {
  return `CKPEDIDO${numero}`.slice(0, 25);
}
