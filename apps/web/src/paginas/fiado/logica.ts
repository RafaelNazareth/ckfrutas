/**
 * Lógica pura do módulo fiado/atacado + clientes (sem React, sem rede): testada em logica.test.ts.
 * Dinheiro em centavos inteiros. Datas no fuso da loja (America/Sao_Paulo).
 */
import { dataLocal, FUSO_LOJA, sinal, somarDias, type CicloSemanal, type TipoLancamento } from '@frutas/dominio';
import type { Cliente, Lancamento } from '../../api/tipos.ts';
import { formatarDinheiro } from '../../formatos.ts';
import { NOME_EMPRESA } from '../../marca.ts';

/** Nome da loja no cabeçalho do extrato: nome comercial do logo (CK Frutas, 11/11/2026). */
export const NOME_LOJA = NOME_EMPRESA;

// ---------- busca de cliente ----------

/** "José da Silva" → "jose da silva" (busca sem acento e sem maiúscula). */
export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Filtra clientes pelo nome/responsável/telefone e ordena: quem tem o termo no nome (começando, depois
 * contendo), depois atacado (maior público), depois ordem alfabética.
 */
export function filtrarClientes<C extends Pick<Cliente, 'nome' | 'tipo'> & Partial<Pick<Cliente, 'responsavel' | 'telefone'>>>(
  clientes: readonly C[],
  busca: string,
): C[] {
  const b = normalizar(busca);
  const digitos = busca.replace(/\D/g, '');
  const casa = (c: C) =>
    !b ||
    normalizar(c.nome).includes(b) ||
    (c.responsavel ? normalizar(c.responsavel).includes(b) : false) ||
    (digitos.length >= 3 && c.telefone ? c.telefone.replace(/\D/g, '').includes(digitos) : false);
  // 0: nome começa com o termo · 1: nome contém · 2: casou só pelo responsável/telefone.
  const relevancia = (c: C) => {
    if (!b) return 0;
    const n = normalizar(c.nome);
    return n.startsWith(b) ? 0 : n.includes(b) ? 1 : 2;
  };
  return clientes
    .filter(casa)
    .sort(
      (x, y) =>
        relevancia(x) - relevancia(y) ||
        (x.tipo === 'ATACADO' ? 0 : 1) - (y.tipo === 'ATACADO' ? 0 : 1) ||
        x.nome.localeCompare(y.nome, 'pt-BR'),
    );
}

// ---------- data e hora no fuso da loja ----------

const partesLoja = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO_LOJA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Instante → "AAAA-MM-DDTHH:mm" no relógio da loja (valor para `<input type="datetime-local">`). */
export function paraCampoDataHora(instante: Date = new Date()): string {
  const p = Object.fromEntries(partesLoja.formatToParts(instante).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/**
 * "AAAA-MM-DDTHH:mm" no relógio da loja → instante ISO com fuso (o que a API espera em `ocorridoEm`).
 * Calcula o deslocamento do fuso da loja naquele momento (não depende do fuso do computador).
 * Retorna null se o texto for inválido.
 */
export function instanteDaLoja(dataHora: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(dataHora);
  if (!m) return null;
  const [, a, me, d, h, mi] = m.map(Number) as [number, number, number, number, number, number];
  const comoUtc = Date.UTC(a, me - 1, d, h, mi);
  if (Number.isNaN(comoUtc)) return null;
  // Quanto o relógio da loja difere do UTC nesse momento (ex.: -180 min em São Paulo).
  const mostrado = paraCampoDataHora(new Date(comoUtc));
  const mm = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(mostrado)!.slice(1).map(Number) as number[];
  const offsetMin = Math.round((Date.UTC(mm[0]!, mm[1]! - 1, mm[2]!, mm[3]!, mm[4]!) - comoUtc) / 60_000);
  const sinalTxt = offsetMin <= 0 ? '-' : '+';
  const abs = Math.abs(offsetMin);
  const fuso = `${sinalTxt}${String(Math.trunc(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
  return `${dataHora}:00${offsetMin === 0 ? '+00:00' : fuso}`;
}

/** Data local "AAAA-MM-DD" → instante ao meio-dia da loja (para lançamentos com só a data, ex.: saldo inicial). */
export function meioDiaDaLoja(data: string): string | null {
  return instanteDaLoja(`${data}T12:00`);
}

// ---------- tipos de lançamento e formas de pagamento ----------

export const NOME_TIPO: Record<TipoLancamento, string> = {
  SALDO_INICIAL: 'Saldo inicial',
  DEBITO: 'Entrega',
  PAGAMENTO: 'Pagamento',
  ESTORNO_PAGAMENTO: 'Estorno de pagamento',
  ESTORNO_DEBITO: 'Estorno de entrega',
};

/**
 * Formas de pagamento do fiado. A API aceita texto livre (até 40 letras); usamos os mesmos códigos do caixa
 * (`FORMAS_PAGAMENTO` do domínio) mais TRANSFERENCIA. PROVISÓRIO: lista final depende da cliente (Q-006/Q-018).
 */
export const FORMAS_PAGAMENTO_FIADO = [
  { valor: 'DINHEIRO', rotulo: 'Dinheiro' },
  { valor: 'PIX', rotulo: 'Pix' },
  { valor: 'CARTAO_DEBITO', rotulo: 'Cartão de débito' },
  { valor: 'CARTAO_CREDITO', rotulo: 'Cartão de crédito' },
  { valor: 'TRANSFERENCIA', rotulo: 'Transferência' },
] as const;

export function rotuloForma(forma: string | null | undefined): string {
  if (!forma) return '';
  return FORMAS_PAGAMENTO_FIADO.find((f) => f.valor === forma)?.rotulo ?? forma;
}

/** Tipo de estorno que desfaz o lançamento (null = não se estorna). */
export function tipoDeEstorno(tipo: TipoLancamento): 'ESTORNO_DEBITO' | 'ESTORNO_PAGAMENTO' | null {
  if (tipo === 'DEBITO' || tipo === 'SALDO_INICIAL') return 'ESTORNO_DEBITO';
  if (tipo === 'PAGAMENTO') return 'ESTORNO_PAGAMENTO';
  return null;
}

/** Quanto ainda pode ser estornado de um lançamento (valor − estornos já feitos sobre ele). */
export function restanteEstornavel(l: Pick<Lancamento, 'id' | 'tipo' | 'valor'>, todos: readonly Pick<Lancamento, 'estornaId' | 'valor'>[]): number {
  if (!tipoDeEstorno(l.tipo)) return 0;
  const ja = todos.filter((x) => x.estornaId === l.id).reduce((a, x) => a + x.valor, 0);
  return Math.max(0, l.valor - ja);
}

/** Valor com sinal para a tela: entrega +, pagamento −. */
export function valorComSinal(l: Pick<Lancamento, 'tipo' | 'valor'>): number {
  return sinal(l.tipo) * l.valor;
}

/**
 * Pagamento maior que a dívida vira crédito do cliente: devolve a pergunta de confirmação, ou null se não passa.
 * `saldo` > 0 é dívida; `valor` é o que o cliente está pagando (centavos).
 */
export function avisoPagamentoAcimaDaDivida(saldo: number, valor: number): string | null {
  const divida = Math.max(saldo, 0);
  if (valor <= divida) return null;
  if (divida === 0) return `O cliente não deve nada. O valor vira crédito de ${formatarDinheiro(valor)}. Confirmar?`;
  return `O valor é maior que a dívida (${formatarDinheiro(divida)}). O excedente vira crédito de ${formatarDinheiro(valor - divida)}. Confirmar?`;
}

/** Saldo em palavras: "Deve R$ 10,00" / "Crédito de R$ 5,00" / "Nada a pagar". */
export function descreverSaldo(centavos: number): string {
  if (centavos > 0) return `Deve ${formatarDinheiro(centavos)}`;
  if (centavos < 0) return `Crédito de ${formatarDinheiro(-centavos)}`;
  return 'Nada a pagar';
}

// ---------- extrato semanal ----------

/** Formato de GET /api/clientes/:id/extrato?data= */
export interface LancamentoExtrato {
  id: string;
  tipo: TipoLancamento;
  valor: number;
  ocorridoEm: string;
  descricao?: string;
  formaPagamento?: string | null;
}

export interface Extrato {
  cliente: { id: string; nome: string; tipo: string };
  clienteId: string;
  ciclo: CicloSemanal;
  saldoAnterior: number;
  lancamentos: LancamentoExtrato[];
  totalDebitos: number;
  totalCreditos: number;
  saldoFinal: number;
}

/** "04/11" a partir de instante ISO ou data local. */
export function diaMes(valor: string): string {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(valor) ? valor : dataLocal(valor);
  return `${d.slice(8, 10)}/${d.slice(5, 7)}`;
}

/** "03/11 a 09/11/2026" (terça a segunda, dia do pagamento). */
export function descreverPeriodo(ciclo: Pick<CicloSemanal, 'inicio' | 'diaPagamento'>): string {
  return `${diaMes(ciclo.inicio)} a ${diaMes(ciclo.diaPagamento)}/${ciclo.diaPagamento.slice(0, 4)}`;
}

/** Semana anterior/seguinte a partir de qualquer data do ciclo. */
export function outraSemana(inicio: string, passos: number): string {
  return somarDias(inicio, 7 * passos);
}

/** Texto do lançamento numa linha do extrato: descrição, ou forma de pagamento, ou o tipo. */
export function textoDoLancamento(l: Pick<LancamentoExtrato, 'tipo' | 'descricao' | 'formaPagamento'>): string {
  const partes: string[] = [];
  if (l.tipo !== 'DEBITO') partes.push(NOME_TIPO[l.tipo]);
  if (l.formaPagamento) partes.push(rotuloForma(l.formaPagamento));
  if (l.descricao) partes.push(l.descricao);
  return partes.join(' · ') || NOME_TIPO[l.tipo];
}

/**
 * Texto curto para colar no WhatsApp (negrito com *asteriscos*).
 * Ex.:
 *   *CK Frutas* · Extrato semanal
 *   Cliente: Mercado Bom Preço
 *   Semana: 03/11 a 09/11/2026
 *   ...
 *   *Total a pagar: R$ 1.200,00*
 */
export function textoWhatsApp(e: Pick<Extrato, 'cliente' | 'ciclo' | 'saldoAnterior' | 'lancamentos' | 'saldoFinal'>, nomeLoja = NOME_LOJA): string {
  const linhas: string[] = [];
  linhas.push(`*${nomeLoja}* · Extrato semanal`);
  linhas.push(`Cliente: ${e.cliente.nome}`);
  linhas.push(`Semana: ${descreverPeriodo(e.ciclo)}`);
  linhas.push('');
  if (e.saldoAnterior !== 0) linhas.push(`Saldo anterior: ${formatarDinheiro(e.saldoAnterior)}`);
  // Agrupa pelo assunto (entrega x pagamento), não pelo sinal: o estorno de um pagamento
  // aumenta a dívida, mas é um ajuste de pagamento e não uma entrega.
  const ehDePagamento = (t: TipoLancamento) => t === 'PAGAMENTO' || t === 'ESTORNO_PAGAMENTO';
  const entregas = e.lancamentos.filter((l) => !ehDePagamento(l.tipo));
  const creditos = e.lancamentos.filter((l) => ehDePagamento(l.tipo));
  const linha = (l: (typeof e.lancamentos)[number]) =>
    `${diaMes(l.ocorridoEm)} ${textoDoLancamento(l)}: ${sinal(l.tipo) > 0 && ehDePagamento(l.tipo) ? '+' : sinal(l.tipo) < 0 ? '-' : ''}${formatarDinheiro(l.valor)}`;
  if (entregas.length) {
    linhas.push('*Entregas*');
    for (const l of entregas) linhas.push(linha(l));
  }
  if (creditos.length) {
    linhas.push('*Pagamentos*');
    for (const l of creditos) linhas.push(linha(l));
  }
  if (!entregas.length && !creditos.length) linhas.push('Sem lançamentos nesta semana.');
  linhas.push('');
  if (e.saldoFinal >= 0) linhas.push(`*Total a pagar: ${formatarDinheiro(e.saldoFinal)}*`);
  else linhas.push(`*Crédito do cliente: ${formatarDinheiro(-e.saldoFinal)}*`);
  return linhas.join('\n');
}

/** Link "wa.me" com o texto (telefone opcional; sem DDI ganha 55). null se o telefone não servir. */
export function linkWhatsApp(texto: string, telefone?: string | null): string {
  let numero = (telefone ?? '').replace(/\D/g, '');
  if (numero.length === 10 || numero.length === 11) numero = `55${numero}`;
  if (numero.length < 12) numero = '';
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
}
