/**
 * Cliente HTTP da retaguarda. Toda chamada à API passa por `api()`.
 * Arquivo cru (foto): `enviarArquivo()`, mesma regra de token/erro/sessão.
 * - Injeta `Authorization: Bearer <token>` (token guardado no localStorage).
 * - Converte resposta de erro `{ erro, detalhes? }` em `ErroApi` com a mensagem do servidor.
 * - Em 401 (sessão vencida/ inválida) limpa a sessão e manda para /login.
 */

export type Metodo = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface DetalheCampo {
  campo: string;
  mensagem: string;
}

export class ErroApi extends Error {
  constructor(
    readonly status: number,
    mensagem: string,
    readonly detalhes?: unknown,
  ) {
    super(mensagem);
    this.name = 'ErroApi';
  }

  /** Erros de validação (HTTP 400 "dados inválidos") por campo: `{ nome: 'Too small…' }`. */
  porCampo(): Record<string, string> {
    const r: Record<string, string> = {};
    if (Array.isArray(this.detalhes)) {
      for (const d of this.detalhes as Partial<DetalheCampo>[]) {
        if (d && typeof d.campo === 'string' && typeof d.mensagem === 'string' && !(d.campo in r)) r[d.campo] = d.mensagem;
      }
    }
    return r;
  }
}

/** Texto amigável para mostrar ao usuário a partir de qualquer erro. */
export function mensagemDeErro(e: unknown): string {
  const t = e instanceof Error && e.message ? e.message : 'Algo deu errado. Tente de novo.';
  return t.charAt(0).toUpperCase() + t.slice(1); // a API manda minúsculo: "login ou senha inválidos"
}

// ---------- token (localStorage pode falhar: modo privado, bloqueio de site) ----------

const CHAVE_TOKEN = 'frutas.token';

export function lerToken(): string | null {
  try {
    return globalThis.localStorage?.getItem(CHAVE_TOKEN) ?? null;
  } catch {
    return null;
  }
}

export function gravarToken(token: string | null): void {
  try {
    if (token) globalThis.localStorage?.setItem(CHAVE_TOKEN, token);
    else globalThis.localStorage?.removeItem(CHAVE_TOKEN);
  } catch {
    /* sem armazenamento: a sessão vale só enquanto a aba estiver aberta */
  }
}

// ---------- sessão expirada ----------

type Ouvinte = () => void;
let aoExpirar: Ouvinte | null = null;

/** O contexto de sessão registra aqui o que fazer em 401 (limpar usuário e ir para /login). */
export function definirAoExpirarSessao(fn: Ouvinte | null): void {
  aoExpirar = fn;
}

function sessaoExpirou(): void {
  gravarToken(null);
  if (aoExpirar) aoExpirar();
  else if (typeof window !== 'undefined') {
    const login = `${import.meta.env.BASE_URL}login`; // '/login' (ou '/repositorio/sistema/login' na demonstração)
    if (window.location.pathname !== login) window.location.assign(login);
  }
}

// ---------- chamada ----------

/** Rotas cujo 401 NÃO significa sessão vencida (ex.: senha errada no login). */
const SEM_REDIRECIONAR_EM_401 = ['/api/auth/login'];

export async function api<T = unknown>(metodo: Metodo, caminho: string, corpo?: unknown): Promise<T> {
  if (corpo === undefined) return requisitar<T>(metodo, caminho);
  return requisitar<T>(metodo, caminho, { tipo: 'application/json', conteudo: JSON.stringify(corpo) });
}

/**
 * Envia um arquivo cru (ex.: foto do produto) com o `Content-Type` do próprio Blob. Mesmo token, mesma regra de
 * erro e de sessão vencida da `api()`; a resposta continua sendo JSON.
 */
export async function enviarArquivo<T = unknown>(metodo: Metodo, caminho: string, arquivo: Blob): Promise<T> {
  return requisitar<T>(metodo, caminho, { tipo: arquivo.type || 'application/octet-stream', conteudo: arquivo });
}

async function requisitar<T>(metodo: Metodo, caminho: string, corpo?: { tipo: string; conteudo: BodyInit }): Promise<T> {
  const cabecalhos: Record<string, string> = { Accept: 'application/json' };
  const token = lerToken();
  if (token) cabecalhos.Authorization = `Bearer ${token}`;
  if (corpo) cabecalhos['Content-Type'] = corpo.tipo;

  let resp: Response;
  try {
    resp = await fetch(caminho, {
      method: metodo,
      headers: cabecalhos,
      body: corpo?.conteudo,
    });
  } catch {
    throw new ErroApi(0, 'Sem conexão com o servidor. Confira a internet e tente de novo.');
  }

  const texto = await resp.text();
  let dados: unknown = undefined;
  if (texto) {
    try {
      dados = JSON.parse(texto);
    } catch {
      dados = undefined;
    }
  }

  if (!resp.ok) {
    const corpoErro = (dados ?? {}) as { erro?: unknown; detalhes?: unknown };
    const mensagem = typeof corpoErro.erro === 'string' ? corpoErro.erro : `Erro ${resp.status} no servidor.`;
    if (resp.status === 401 && !SEM_REDIRECIONAR_EM_401.includes(caminho.split('?')[0] ?? '')) sessaoExpirou();
    throw new ErroApi(resp.status, mensagem, corpoErro.detalhes);
  }
  return dados as T;
}

/** Monta query string ignorando valores vazios: `comQuery('/api/clientes', { busca: 'ze', tipo: undefined })`. */
export function comQuery(caminho: string, params: Record<string, string | number | boolean | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `${caminho}?${s}` : caminho;
}
