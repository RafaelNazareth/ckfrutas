/**
 * Sessão do usuário logado. Use `useSessao()` em qualquer página:
 *   const { usuario, pode, sair } = useSessao();
 *   if (pode('fiado.estornar')) ...
 * As permissões vêm de @frutas/dominio (mesma matriz que a API usa em `exigir`).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { pode as podeNoDominio, type Acao } from '@frutas/dominio';
import { api, definirAoExpirarSessao, gravarToken, lerToken } from '../api/cliente.ts';
import type { RespostaLogin, UsuarioLogado } from '../api/tipos.ts';

const CHAVE_USUARIO = 'frutas.usuario';

function lerUsuarioGuardado(): UsuarioLogado | null {
  try {
    const t = localStorage.getItem(CHAVE_USUARIO);
    return t ? (JSON.parse(t) as UsuarioLogado) : null;
  } catch {
    return null;
  }
}

function guardarUsuario(u: UsuarioLogado | null): void {
  try {
    if (u) localStorage.setItem(CHAVE_USUARIO, JSON.stringify(u));
    else localStorage.removeItem(CHAVE_USUARIO);
  } catch {
    /* sem armazenamento: segue só em memória */
  }
}

export interface Sessao {
  usuario: UsuarioLogado | null;
  /** true enquanto confere com a API se o token guardado ainda vale. */
  conferindo: boolean;
  entrar(login: string, senha: string): Promise<UsuarioLogado>;
  sair(): Promise<void>;
  /**
   * Como a última sessão terminou: 'sair' (botão Sair → próximo login vai para o painel) ou 'expirou'
   * (401 → pode voltar à tela de antes se for o mesmo usuário). null enquanto ninguém saiu.
   */
  fim: { motivo: 'sair' | 'expirou'; usuarioId: string | null } | null;
  /** Mesma regra da API: `pode('produto.editar')` só é true para ADMIN. */
  pode(acao: Acao): boolean;
}

const ContextoSessao = createContext<Sessao | null>(null);

export function ProvedorSessao({ children }: { children: ReactNode }) {
  const [usuario, setUsuario] = useState<UsuarioLogado | null>(() => (lerToken() ? lerUsuarioGuardado() : null));
  const [conferindo, setConferindo] = useState<boolean>(() => lerToken() !== null);
  const [fim, setFim] = useState<Sessao['fim']>(null);
  const idAtual = useRef<string | null>(usuario?.id ?? null);
  idAtual.current = usuario?.id ?? idAtual.current;

  const limparComo = useCallback((motivo: 'sair' | 'expirou') => {
    setFim({ motivo, usuarioId: idAtual.current });
    idAtual.current = null;
    gravarToken(null);
    guardarUsuario(null);
    setUsuario(null);
  }, []);
  const limpar = useCallback(() => limparComo('expirou'), [limparComo]);

  // Em qualquer 401 da API: limpa o usuário; o <ExigirLogin> manda para /login.
  useEffect(() => {
    definirAoExpirarSessao(limpar);
    return () => definirAoExpirarSessao(null);
  }, [limpar]);

  // Ao abrir o sistema com token guardado, confirma com a API (perfil pode ter mudado).
  useEffect(() => {
    if (!lerToken()) return;
    let vivo = true;
    api<{ usuario: UsuarioLogado }>('GET', '/api/auth/eu')
      .then((r) => {
        if (!vivo) return;
        guardarUsuario(r.usuario);
        setUsuario(r.usuario);
      })
      .catch(() => {
        /* 401 já limpou a sessão; sem rede mantém o usuário guardado */
      })
      .finally(() => vivo && setConferindo(false));
    return () => {
      vivo = false;
    };
  }, []);

  const entrar = useCallback(async (login: string, senha: string) => {
    const r = await api<RespostaLogin>('POST', '/api/auth/login', { login, senha });
    gravarToken(r.token);
    guardarUsuario(r.usuario);
    idAtual.current = r.usuario.id;
    setFim(null);
    setUsuario(r.usuario);
    return r.usuario;
  }, []);

  const sair = useCallback(async () => {
    try {
      await api('POST', '/api/auth/logout');
    } catch {
      /* mesmo sem rede, sai localmente */
    }
    limparComo('sair');
  }, [limparComo]);

  const valor = useMemo<Sessao>(
    () => ({
      usuario,
      conferindo,
      fim,
      entrar,
      sair,
      // Ajustes da ADMIN vêm da API; sem eles (sessão antiga, offline), vale a matriz padrão.
      pode: (acao) => (usuario ? (usuario.permissoes ? usuario.permissoes.includes(acao) : podeNoDominio(usuario.perfil, acao)) : false),
    }),
    [usuario, conferindo, fim, entrar, sair],
  );

  return <ContextoSessao.Provider value={valor}>{children}</ContextoSessao.Provider>;
}

export function useSessao(): Sessao {
  const s = useContext(ContextoSessao);
  if (!s) throw new Error('useSessao precisa estar dentro de <ProvedorSessao>'); // erro de programação, não de negócio
  return s;
}
