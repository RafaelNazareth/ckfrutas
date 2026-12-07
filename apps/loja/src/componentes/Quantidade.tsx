import { textoQuantidade } from '../logica/carrinho.ts';
import type { ProdutoLoja } from '../logica/tipos.ts';
import { IconeMais, IconeMenos } from './Icones.tsx';

/** − 1,5 kg + : botões grandes para o dedo. `escura` fica por cima da foto no cartão da vitrine. */
export function Quantidade({
  produto,
  milesimos,
  aoMudar,
  variante = 'clara',
}: {
  produto: Pick<ProdutoLoja, 'nome' | 'unidade'>;
  milesimos: number;
  aoMudar: (d: 1 | -1) => void;
  variante?: 'clara' | 'escura' | 'ouro';
}) {
  return (
    <div className={`qtd qtd--${variante}`} role="group" aria-label={`Quantidade de ${produto.nome}`}>
      <button type="button" onClick={() => aoMudar(-1)} aria-label={`Menos ${produto.nome}`}>
        <IconeMenos tamanho={18} />
      </button>
      <output aria-live="polite">{textoQuantidade(produto, milesimos)}</output>
      <button type="button" onClick={() => aoMudar(1)} aria-label={`Mais ${produto.nome}`}>
        <IconeMais tamanho={18} />
      </button>
    </div>
  );
}
