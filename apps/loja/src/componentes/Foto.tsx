import { useState } from 'react';
import { iniciais } from '../formatos.ts';

/**
 * Foto real do produto: a mesma enviada no cadastro da retaguarda (e usada no caixa).
 * Sem foto, ou se ela não carregar, mostra um quadro neutro com as iniciais (nunca emoji).
 */
export function Foto({ nome, url, className = '', prioridade = false }: { nome: string; url: string | null; className?: string; prioridade?: boolean }) {
  const [falhou, setFalhou] = useState(false);
  if (url && !falhou) {
    return (
      <img
        className={`foto ${className}`}
        src={url}
        alt=""
        loading={prioridade ? 'eager' : 'lazy'}
        decoding="async"
        width="1000"
        height="1000"
        onError={() => setFalhou(true)}
      />
    );
  }
  return (
    <span className={`foto foto--sem ${className}`} aria-hidden="true">
      <span>{iniciais(nome)}</span>
    </span>
  );
}
