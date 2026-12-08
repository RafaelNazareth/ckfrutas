import { useLoja } from '../estado.tsx';
import { dinheiro } from '../formatos.ts';

/** Depois do "Pedir de novo": o que não voltou para o carrinho e o que mudou de preço desde aquele pedido. */
export function AvisoRepeticao() {
  const { repeticao } = useLoja();
  if (!repeticao || (!repeticao.indisponiveis.length && !repeticao.precoMudou.length)) return null;
  return (
    <div className="aviso repeticao gaveta__aviso" role="status">
      <strong>Pedido repetido com os preços de hoje.</strong>
      {repeticao.indisponiveis.length > 0 && <p>Não disponível agora: {repeticao.indisponiveis.join(', ')}.</p>}
      {repeticao.precoMudou.length > 0 && (
        <ul>
          {repeticao.precoMudou.map((m) => (
            <li key={m.nome}>
              {m.nome}: era {dinheiro(m.antesCentavos)}, agora {dinheiro(m.agoraCentavos)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
