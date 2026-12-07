/** Lógica pura do formulário de cliente (testada em formCliente.test.ts). */
import type { Cliente } from '../../api/tipos.ts';

export interface ValoresCliente {
  nome: string;
  tipo: 'ATACADO' | 'VAREJO';
  responsavel: string;
  telefone: string;
  documento: string;
  endereco: string;
  observacao: string;
  cicloCobranca: 'SEMANAL' | 'A_VISTA';
}

/** Campos de texto opcionais (a API aceita null para limpar). */
const OPCIONAIS = ['responsavel', 'telefone', 'documento', 'endereco', 'observacao'] as const;

export function valoresVazios(): ValoresCliente {
  return { nome: '', tipo: 'ATACADO', responsavel: '', telefone: '', documento: '', endereco: '', observacao: '', cicloCobranca: 'SEMANAL' };
}

export function valoresDoCliente(c: Cliente): ValoresCliente {
  return {
    nome: c.nome,
    tipo: c.tipo,
    responsavel: c.responsavel ?? '',
    telefone: c.telefone ?? '',
    documento: c.documento ?? '',
    endereco: c.endereco ?? '',
    observacao: c.observacao ?? '',
    cicloCobranca: c.cicloCobranca,
  };
}

/** Ciclo padrão por tipo (mesma regra da API): atacado paga por semana, varejo à vista. */
export function cicloPadrao(tipo: ValoresCliente['tipo']): ValoresCliente['cicloCobranca'] {
  return tipo === 'ATACADO' ? 'SEMANAL' : 'A_VISTA';
}

/**
 * Corpo para POST /api/clientes (novo: campos vazios ficam de fora) ou PATCH /api/clientes/:id
 * (edição: só o que mudou; campo apagado vai como null).
 */
export function corpoCliente(v: ValoresCliente, original?: Cliente): Record<string, unknown> {
  const corpo: Record<string, unknown> = {};
  const nome = v.nome.trim();
  if (!original || nome !== original.nome) corpo.nome = nome;
  if (!original || v.tipo !== original.tipo) corpo.tipo = v.tipo;
  if (!original || v.cicloCobranca !== original.cicloCobranca) corpo.cicloCobranca = v.cicloCobranca;
  for (const campo of OPCIONAIS) {
    const t = v[campo].trim();
    if (!original) {
      if (t) corpo[campo] = t;
    } else if ((t || null) !== (original[campo] ?? null)) {
      corpo[campo] = t || null;
    }
  }
  return corpo;
}

/** Validação mínima na tela (o resto é da API). */
export function validarCliente(v: ValoresCliente): Record<string, string> {
  const erros: Record<string, string> = {};
  if (!v.nome.trim()) erros.nome = 'Informe o nome do cliente';
  const digitos = v.telefone.replace(/\D/g, '');
  if (v.telefone.trim() && digitos.length < 8) erros.telefone = 'Telefone incompleto. Exemplo: (11) 98888-7777';
  return erros;
}

/** Mensagens da API (zod, em inglês) por campo → texto curto em português. */
export function traduzirErroCampo(campo: string, mensagem: string): string {
  if (/too big|at most|max/i.test(mensagem)) return 'Texto longo demais';
  if (/too small|at least|min/i.test(mensagem)) return campo === 'nome' ? 'Informe o nome do cliente' : 'Preencha este campo';
  if (/invalid option|expected one of/i.test(mensagem)) return 'Escolha uma das opções';
  return mensagem;
}
