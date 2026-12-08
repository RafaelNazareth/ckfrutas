/**
 * Contas da tela de despesas (puras, testadas em logica.test.ts). Regras (categoria, data, estorno) ficam em
 * @frutas/dominio/despesas.ts e na API; aqui só o básico do formulário.
 */
import type { FormaPagamentoDespesa } from '@frutas/dominio';

export interface FormDespesa {
  data: string;
  descricao: string;
  categoria: string;
  valorCentavos: number | null;
  formaPagamento: FormaPagamentoDespesa | '';
}

export interface CorpoDespesa {
  data: string;
  descricao: string;
  categoria: string;
  valorCentavos: number;
  formaPagamento: FormaPagamentoDespesa;
}

/** Confere o básico (vazio/formato) e devolve o corpo do POST ou os erros por campo. */
export function montarDespesa(f: FormDespesa, hoje: string): { corpo: CorpoDespesa } | { erros: Record<string, string> } {
  const erros: Record<string, string> = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.data)) erros.data = 'Informe a data';
  else if (f.data > hoje) erros.data = 'A data não pode ser no futuro';
  if (!f.descricao.trim()) erros.descricao = 'Diga o que foi pago';
  if (!f.categoria.trim()) erros.categoria = 'Escolha ou digite a categoria';
  if (f.valorCentavos === null || f.valorCentavos <= 0) erros.valorCentavos = 'Informe o valor';
  if (!f.formaPagamento) erros.formaPagamento = 'Escolha como foi pago';
  if (Object.keys(erros).length > 0) return { erros };
  return {
    corpo: {
      data: f.data,
      descricao: f.descricao.trim(),
      categoria: f.categoria.trim(),
      valorCentavos: f.valorCentavos!,
      formaPagamento: f.formaPagamento as FormaPagamentoDespesa,
    },
  };
}

export function formVazio(hoje: string): FormDespesa {
  return { data: hoje, descricao: '', categoria: '', valorCentavos: null, formaPagamento: '' };
}
