/** Lógica pura das telas fiscais (testada em logica.test.ts). Validação de regra fica no domínio/servidor. */
import { CRTS, ORIGENS_MERCADORIA, type DadosFiscais, type StatusNota } from '@frutas/dominio';
import type { ConfiguracaoFiscalApi, ResumoNota } from './tipos.ts';

/** Selo de cada status (classes .selo-- de estilos/componentes.css). */
export function classeSelo(status: StatusNota): string {
  switch (status) {
    case 'AUTORIZADA':
      return 'selo selo--ok';
    case 'REJEITADA':
      return 'selo selo--perigo';
    case 'PENDENTE':
    case 'CONTINGENCIA':
      return 'selo selo--alerta';
    case 'CANCELADA':
      return 'selo';
  }
}

export function podeReemitir(n: Pick<ResumoNota, 'status'>): boolean {
  return n.status === 'REJEITADA' || n.status === 'PENDENTE';
}

export function podeCancelar(n: Pick<ResumoNota, 'status'>): boolean {
  return n.status === 'AUTORIZADA';
}

/** "2026-12-08" → "2026-12" */
export function mesDe(data: string): string {
  return data.slice(0, 7);
}

/** Primeiro dia do mês da data ("2026-12-08" → "2026-12-01"). */
export function inicioDoMes(data: string): string {
  return `${data.slice(0, 7)}-01`;
}

export const OPCOES_CRT = Object.entries(CRTS).map(([valor, rotulo]) => ({ valor, rotulo: `${valor} · ${rotulo}` }));
export const OPCOES_ORIGEM = Object.entries(ORIGENS_MERCADORIA).map(([valor, rotulo]) => ({ valor, rotulo: `${valor} · ${rotulo}` }));

/** Formulário de dados fiscais (texto) ⇄ API (null = herdar da categoria). */
export interface FormFiscal {
  ncm: string;
  cfop: string;
  situacaoTributaria: string;
  origem: string;
}

export function formFiscal(d: DadosFiscais | null | undefined): FormFiscal {
  return {
    ncm: d?.ncm ?? '',
    cfop: d?.cfop ?? '',
    situacaoTributaria: d?.situacaoTributaria ?? '',
    origem: d?.origem === null || d?.origem === undefined ? '' : String(d.origem),
  };
}

export function corpoFiscal(f: FormFiscal) {
  const t = (v: string) => (v.trim() === '' ? null : v.trim());
  return {
    ncm: t(f.ncm),
    cfop: t(f.cfop),
    situacaoTributaria: t(f.situacaoTributaria),
    origem: f.origem === '' ? null : Number(f.origem),
  };
}

/** Formulário da configuração fiscal (texto) ⇄ API. */
export interface FormConfig {
  ambiente: ConfiguracaoFiscalApi['ambiente'];
  cnpj: string;
  inscricaoEstadual: string;
  razaoSocial: string;
  crt: string;
  serie: string;
  proximoNumero: string;
  cscId: string;
}

export function formConfig(c: ConfiguracaoFiscalApi): FormConfig {
  return {
    ambiente: c.ambiente,
    cnpj: c.cnpj ?? '',
    inscricaoEstadual: c.inscricaoEstadual ?? '',
    razaoSocial: c.razaoSocial ?? '',
    crt: c.crt === null ? '' : String(c.crt),
    serie: String(c.serie),
    proximoNumero: String(c.proximoNumero),
    cscId: c.cscId ?? '',
  };
}

export function corpoConfig(f: FormConfig) {
  const t = (v: string) => (v.trim() === '' ? null : v.trim());
  return {
    ambiente: f.ambiente,
    cnpj: t(f.cnpj),
    inscricaoEstadual: t(f.inscricaoEstadual),
    razaoSocial: t(f.razaoSocial),
    crt: f.crt === '' ? null : Number(f.crt),
    serie: Number(f.serie.replace(/\D/g, '') || '0'),
    proximoNumero: Number(f.proximoNumero.replace(/\D/g, '') || '0'),
    cscId: t(f.cscId),
  };
}

/** Texto do "dados fiscais incompletos" (vazio = completo). */
export function textoFaltando(faltando: readonly string[]): string {
  return faltando.length === 0 ? '' : `Falta: ${faltando.join(', ')}`;
}
