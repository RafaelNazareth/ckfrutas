import { useCallback, useState } from 'react';
import { iniciaisProduto } from '@frutas/dominio';
import css from './FotoProduto.module.css';

export type TamanhoFoto = 'p' | 'm' | 'g';

export interface PropsFotoProduto {
  /** Nome do produto: gera as iniciais quando não há foto (regra do domínio: iniciaisProduto). */
  nome: string;
  /** Caminho servido pela API (GET /api/loja/fotos/:id). null/ausente = sem foto. */
  fotoUrl?: string | null;
  /**
   * p = miniatura de lista (40px), m = destaque (64px), g = ocupa a largura do pai (quadrado).
   * Padrão: p.
   */
  tamanho?: TamanhoFoto;
  /**
   * Texto alternativo. Padrão vazio: quase sempre o nome já aparece ao lado e o leitor de tela não precisa
   * ouvir duas vezes. Passe o nome quando a foto aparecer sozinha.
   */
  alt?: string;
  /** Carregar já (foto do topo da tela). Padrão: preguiçoso. */
  prioridade?: boolean;
  className?: string;
}

/**
 * Foto do produto (a mesma do site). Sem foto, ou se a imagem não carregar (ex.: offline sem cache),
 * mostra um quadro neutro com as iniciais do produto. Nunca usa emoji.
 */
export function FotoProduto({ nome, fotoUrl, tamanho = 'p', alt = '', prioridade, className }: PropsFotoProduto) {
  // A chave reinicia o estado de erro/carregada quando a foto muda.
  return <FotoInterna key={fotoUrl ?? ''} {...{ nome, fotoUrl, tamanho, alt, prioridade, className }} />;
}

function FotoInterna({ nome, fotoUrl, tamanho = 'p', alt, prioridade, className }: PropsFotoProduto) {
  const [falhou, setFalhou] = useState(false);
  const [carregada, setCarregada] = useState(false);
  // Imagem que já estava no cache pode terminar antes do onLoad ser ligado.
  const aoMontar = useCallback((img: HTMLImageElement | null) => {
    if (img?.complete && img.naturalWidth > 0) setCarregada(true);
  }, []);

  const classes = [css.foto, css[`foto_${tamanho}`], className].filter(Boolean).join(' ');
  const comFoto = !!fotoUrl && !falhou;

  return (
    <span className={classes} data-estado={comFoto ? (carregada ? 'pronta' : 'carregando') : 'vazia'}>
      {comFoto ? (
        <img
          ref={aoMontar}
          className={css.imagem}
          src={fotoUrl}
          alt={alt}
          loading={prioridade ? 'eager' : 'lazy'}
          decoding="async"
          draggable={false}
          onLoad={() => setCarregada(true)}
          onError={() => setFalhou(true)}
        />
      ) : (
        <span className={css.iniciais} role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true}>
          {iniciaisProduto(nome)}
        </span>
      )}
    </span>
  );
}
