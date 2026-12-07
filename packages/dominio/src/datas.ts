import { ErroValorInvalido } from './dinheiro.ts';

/** Datas no fuso da loja (RN-REL-07). Data "local" = string 'AAAA-MM-DD'. */

export const FUSO_LOJA = 'America/Sao_Paulo';

const formatadorDataLocal = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO_LOJA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export type DataLocal = string;

export function dataLocal(instante: Date | string): DataLocal {
  const d = typeof instante === 'string' ? new Date(instante) : instante;
  if (Number.isNaN(d.getTime())) throw new ErroValorInvalido(`data inválida: ${String(instante)}`);
  return formatadorDataLocal.format(d);
}

function validarDataLocal(data: DataLocal): void {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(data) ? new Date(`${data}T12:00:00Z`) : null;
  // Recusa datas inexistentes (ex.: 2026-02-30), que o Date "rolaria" para outro dia.
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== data) {
    throw new ErroValorInvalido(`data inválida: ${data}`);
  }
}

/** Dia da semana de uma data local: 0 = domingo … 6 = sábado. */
export function diaDaSemana(data: DataLocal): number {
  validarDataLocal(data);
  return new Date(`${data}T12:00:00Z`).getUTCDay();
}

export function somarDias(data: DataLocal, dias: number): DataLocal {
  validarDataLocal(data);
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export function formatarDataBR(data: DataLocal): string {
  validarDataLocal(data);
  const [a, m, d] = data.split('-');
  return `${d}/${m}/${a}`;
}
