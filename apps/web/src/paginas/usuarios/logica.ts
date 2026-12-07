/**
 * Regras de tela dos usuários (puras, testadas em logica.test.ts).
 * O que cada perfil pode vem da mesma matriz que a API usa (`ACOES` em @frutas/dominio/permissoes.ts).
 */
import { ACOES, PERFIS, type Acao, type Perfil } from '@frutas/dominio';

/** GET /api/usuarios */
export interface Usuario {
  id: string;
  nome: string;
  login: string;
  perfil: Perfil;
  ativo: boolean;
  criadoEm: string;
}

export const NOME_PERFIL: Record<Perfil, string> = {
  ADMIN: 'Administrador',
  OPERADOR: 'Operador',
  CONSULTA: 'Consulta',
};

export const RESUMO_PERFIL: Record<Perfil, string> = {
  ADMIN: 'Pode tudo: preços, usuários, estornos, perdas.',
  OPERADOR: 'Dia a dia: caixa, entregas, pagamentos e compras.',
  CONSULTA: 'Só olha: relatórios, dívidas e produtos.',
};

/** Lista das ações que o perfil pode (descrições de ACOES), na ordem da matriz. */
export function permissoesDoPerfil(perfil: Perfil): string[] {
  return (Object.keys(ACOES) as Acao[])
    .filter((a) => (ACOES[a].perfis as readonly Perfil[]).includes(perfil))
    .map((a) => ACOES[a].descricao);
}

export const OPCOES_PERFIL = PERFIS.map((p) => ({ valor: p, rotulo: `${NOME_PERFIL[p]} — ${RESUMO_PERFIL[p]}` }));

/**
 * Regras da API (PATCH /api/usuarios/:id): ninguém tira o próprio acesso de administrador,
 * e precisa sobrar pelo menos um ADMIN ativo.
 */
export function podeTirarAdmin(alvo: Pick<Usuario, 'id' | 'perfil' | 'ativo'>, euId: string, todos: readonly Pick<Usuario, 'perfil' | 'ativo'>[]): {
  pode: boolean;
  motivo?: string;
} {
  if (alvo.perfil !== 'ADMIN' || !alvo.ativo) return { pode: true };
  if (alvo.id === euId) return { pode: false, motivo: 'Você não pode tirar o seu próprio acesso de administrador.' };
  const admins = todos.filter((u) => u.perfil === 'ADMIN' && u.ativo).length;
  if (admins <= 1) return { pode: false, motivo: 'Precisa ficar pelo menos um administrador ativo.' };
  return { pode: true };
}

/** Mesmo formato da API: 3 a 40 caracteres, letras minúsculas, números, ponto, hífen, sublinhado. */
export function normalizarLogin(texto: string): string {
  return texto.trim().toLowerCase();
}

export function erroLogin(login: string): string | null {
  const l = normalizarLogin(login);
  if (!l) return 'Informe o login';
  if (!/^[a-z0-9._-]{3,40}$/.test(l)) return 'Use de 3 a 40 letras sem acento, números, ponto ou hífen';
  return null;
}

export function erroSenha(senha: string): string | null {
  if (!senha) return 'Informe a senha';
  if (senha.length < 8) return 'A senha precisa de pelo menos 8 caracteres';
  return null;
}

/** Corpo do PATCH só com o que mudou (a API usa coalesce: campo ausente fica como está). */
export function mudancasUsuario(
  atual: Pick<Usuario, 'nome' | 'perfil'>,
  novo: { nome: string; perfil: Perfil; senha: string },
): { nome?: string; perfil?: Perfil; senha?: string } {
  const r: { nome?: string; perfil?: Perfil; senha?: string } = {};
  const nome = novo.nome.trim();
  if (nome && nome !== atual.nome) r.nome = nome;
  if (novo.perfil !== atual.perfil) r.perfil = novo.perfil;
  if (novo.senha) r.senha = novo.senha;
  return r;
}
