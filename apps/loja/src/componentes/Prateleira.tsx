import { useEffect, useRef, useState } from 'react';
import type { ProdutoLoja } from '../logica/tipos.ts';
import { CartaoProduto } from './CartaoProduto.tsx';
import { IconeSeta } from './Icones.tsx';

/**
 * Fileira de produtos que rola de lado (como a prateleira de um corredor). No computador, setas;
 * no celular, o dedo. Os cartões encaixam (scroll-snap) para não parar no meio de uma foto.
 */
export function Prateleira({ produtos, rotulo, prioridade = false }: { produtos: ProdutoLoja[]; rotulo: string; prioridade?: boolean }) {
  const trilho = useRef<HTMLUListElement>(null);
  const [pontas, setPontas] = useState({ inicio: true, fim: false });

  useEffect(() => {
    const t = trilho.current;
    if (!t) return;
    const medir = () => setPontas({ inicio: t.scrollLeft < 8, fim: t.scrollLeft + t.clientWidth >= t.scrollWidth - 8 });
    medir();
    t.addEventListener('scroll', medir, { passive: true });
    window.addEventListener('resize', medir);
    return () => {
      t.removeEventListener('scroll', medir);
      window.removeEventListener('resize', medir);
    };
  }, [produtos.length]);

  function rolar(direcao: 1 | -1) {
    const t = trilho.current;
    if (!t) return;
    const reduzir = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    t.scrollBy({ left: direcao * t.clientWidth * 0.85, behavior: reduzir ? 'auto' : 'smooth' });
  }

  return (
    <div className="prateleira">
      <ul className="prateleira__trilho" ref={trilho} aria-label={rotulo}>
        {produtos.map((p, i) => (
          <CartaoProduto key={p.id} produto={p} prioridade={prioridade && i < 5} />
        ))}
      </ul>
      {!pontas.inicio && (
        <button type="button" className="prateleira__seta prateleira__seta--esq" onClick={() => rolar(-1)} aria-label={`Voltar em ${rotulo}`}>
          <IconeSeta direcao="esquerda" tamanho={22} />
        </button>
      )}
      {!pontas.fim && (
        <button type="button" className="prateleira__seta prateleira__seta--dir" onClick={() => rolar(1)} aria-label={`Mais em ${rotulo}`}>
          <IconeSeta tamanho={22} />
        </button>
      )}
    </div>
  );
}
