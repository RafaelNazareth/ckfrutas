import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { IconeSeta } from './Icones.tsx';

export interface Banner {
  id: string;
  /** Nome do slide para leitores de tela ("Destaque da semana", "Atacado"...). */
  rotulo: string;
  tema: 'ouro' | 'preto' | 'claro';
  conteudo: ReactNode;
}

const INTERVALO_MS = 6500;

/**
 * Banners rotativos da capa, como nos sites de supermercado (Extra, Atacadão, Rossi), mas feitos em HTML
 * com as fotos reais do catálogo: o texto continua legível, traduzível e fácil de trocar.
 * Acessível (padrão "carrossel" da WAI): para ao passar o mouse ou focar, botão de pausa, slides fora de vista ficam inertes.
 * Com "reduzir movimento" ligado, não troca sozinho.
 */
export function Banners({ banners }: { banners: Banner[] }) {
  const [atual, setAtual] = useState(0);
  const [pausado, setPausado] = useState(false);
  const [parado, setParado] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const total = banners.length;
  const toque = useRef<number | null>(null);

  const ir = useCallback((i: number) => setAtual(((i % total) + total) % total), [total]);

  useEffect(() => {
    if (total < 2 || pausado || parado) return;
    const t = window.setTimeout(() => ir(atual + 1), INTERVALO_MS);
    return () => window.clearTimeout(t);
  }, [atual, pausado, parado, total, ir]);

  if (total === 0) return null;

  return (
    <section
      className="banners"
      aria-roledescription="carrossel"
      aria-label="Novidades da loja"
      onMouseEnter={() => setPausado(true)}
      onMouseLeave={() => setPausado(false)}
      onFocus={() => setPausado(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setPausado(false)}
      onTouchStart={(e) => (toque.current = e.touches[0]?.clientX ?? null)}
      onTouchEnd={(e) => {
        const inicio = toque.current;
        const fim = e.changedTouches[0]?.clientX;
        toque.current = null;
        if (inicio == null || fim == null || Math.abs(fim - inicio) < 50) return;
        ir(atual + (fim < inicio ? 1 : -1));
      }}
    >
      <div className="banners__trilho" style={{ transform: `translateX(-${atual * 100}%)` }} aria-live={pausado || parado ? 'polite' : 'off'}>
        {banners.map((b, i) => (
          <div
            key={b.id}
            className={`banner banner--${b.tema}`}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} de ${total}: ${b.rotulo}`}
            inert={i !== atual}
          >
            {b.conteudo}
          </div>
        ))}
      </div>

      {total > 1 && (
        <>
          <button type="button" className="banners__seta banners__seta--esq" onClick={() => ir(atual - 1)} aria-label="Banner anterior">
            <IconeSeta direcao="esquerda" tamanho={22} />
          </button>
          <button type="button" className="banners__seta banners__seta--dir" onClick={() => ir(atual + 1)} aria-label="Próximo banner">
            <IconeSeta tamanho={22} />
          </button>
          <div className="banners__controles">
            <button
              type="button"
              className="banners__pausa"
              onClick={() => setParado((p) => !p)}
              aria-label={parado ? 'Voltar a passar os banners' : 'Parar os banners'}
            >
              {parado ? (
                <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                  <path d="M3 1.5v9l7-4.5z" fill="currentColor" />
                </svg>
              ) : (
                <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                  <path d="M3 1.5h2v9H3zM7 1.5h2v9H7z" fill="currentColor" />
                </svg>
              )}
            </button>
            {banners.map((b, i) => (
              <button
                key={b.id}
                type="button"
                className="banners__ponto"
                aria-current={i === atual ? 'true' : undefined}
                aria-label={`Ver banner ${i + 1}: ${b.rotulo}`}
                onClick={() => ir(i)}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
