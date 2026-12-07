import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import type { Acao } from '@frutas/dominio';
import { Carregando } from '../componentes/Carregando.tsx';
import { Aviso } from '../componentes/Aviso.tsx';
import { useSessao } from './sessao.tsx';
import type { EstadoLogin } from './destino.ts';

/**
 * Só renderiza logado; senão manda para /login. Depois de "Sair" não guarda a tela (o próximo login vai para o
 * painel); em sessão vencida guarda a tela e quem estava logado (ver destinoAposLogin).
 */
export function ExigirLogin({ children }: { children: ReactNode }) {
  const { usuario, conferindo, fim } = useSessao();
  const local = useLocation();
  if (!usuario && conferindo) return <Carregando texto="Abrindo…" />;
  if (!usuario) {
    if (fim?.motivo === 'sair') return <Navigate to="/login" replace />;
    const estado: EstadoLogin = { de: local.pathname + local.search, usuarioId: fim?.usuarioId ?? null };
    return <Navigate to="/login" replace state={estado} />;
  }
  return <>{children}</>;
}

/** Bloqueia a página para quem não tem a permissão (a API também recusa; isto é só para não mostrar a tela). */
export function ExigirPermissao({ acao, children }: { acao: Acao; children: ReactNode }) {
  const { pode } = useSessao();
  if (!pode(acao)) return <Aviso tipo="erro">Seu perfil não tem acesso a esta tela.</Aviso>;
  return <>{children}</>;
}
