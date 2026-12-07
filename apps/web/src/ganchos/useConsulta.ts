import { useCallback, useEffect, useState } from 'react';
import { api, mensagemDeErro } from '../api/cliente.ts';

export interface Consulta<T> {
  dados: T | undefined;
  /** Mensagem pronta para mostrar (já vem do servidor). */
  erro: string | null;
  carregando: boolean;
  recarregar: () => void;
}

/** Resultado guardado junto do caminho que o produziu. */
export interface Resultado<T> {
  caminho: string;
  dados?: T;
  erro?: string;
}

/**
 * Busca `GET caminho` e devolve dados/erro/carregando. Recarrega quando o caminho muda.
 * Passe `null` para não buscar ainda (ex.: esperando um id).
 *
 * Quando o caminho muda, os dados do caminho anterior NÃO são devolvidos (evita mostrar o dia/cliente
 * anterior enquanto carrega). Em `recarregar()` do mesmo caminho os dados atuais continuam até chegar a resposta.
 *
 *   const { dados, erro, carregando, recarregar } = useConsulta<Cliente[]>(comQuery('/api/clientes', { busca }));
 */
export function useConsulta<T>(caminho: string | null): Consulta<T> {
  const [resultado, setResultado] = useState<Resultado<T> | null>(null);
  const [buscando, setBuscando] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);

  useEffect(() => {
    if (caminho === null) {
      setBuscando(null);
      return;
    }
    let vivo = true;
    setBuscando(caminho);
    api<T>('GET', caminho)
      .then((r) => {
        if (vivo) setResultado({ caminho, dados: r });
      })
      .catch((e: unknown) => {
        // Erro de recarga mantém os dados que já estavam na tela.
        if (vivo) setResultado((ant) => ({ caminho, dados: ant?.caminho === caminho ? ant.dados : undefined, erro: mensagemDeErro(e) }));
      })
      .finally(() => {
        if (vivo) setBuscando(null);
      });
    return () => {
      vivo = false;
    };
  }, [caminho, versao]);

  const recarregar = useCallback(() => setVersao((v) => v + 1), []);
  return { ...estadoDaConsulta(caminho, resultado, buscando), recarregar };
}

/** Só devolve o que é do caminho atual (parte pura do hook, testada em useConsulta.test.ts). */
export function estadoDaConsulta<T>(
  caminho: string | null,
  resultado: Resultado<T> | null,
  buscando: string | null,
): Omit<Consulta<T>, 'recarregar'> {
  const doCaminhoAtual = caminho !== null && resultado?.caminho === caminho ? resultado : null;
  // Caminho novo ainda sem resposta (mesmo antes do efeito rodar) = carregando.
  const carregando = caminho !== null && (buscando === caminho || !doCaminhoAtual);
  return { dados: doCaminhoAtual?.dados, erro: carregando ? null : (doCaminhoAtual?.erro ?? null), carregando };
}
