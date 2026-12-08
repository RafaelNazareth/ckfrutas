import { UNIDADES } from '@frutas/dominio';
import { useLoja } from '../estado.tsx';
import { partesPreco, porUnidade } from '../formatos.ts';
import { apoioDoPreco } from '../logica/preco.ts';
import type { ProdutoLoja } from '../logica/tipos.ts';
import { Foto } from './Foto.tsx';
import { IconeMais } from './Icones.tsx';
import { Quantidade } from './Quantidade.tsx';

/** Preço em destaque, como a plaquinha da banca: "R$" pequeno, número grande, centavos no alto. */
export function Preco({ centavos, tamanho = 'm' }: { centavos: number; tamanho?: 'm' | 'g' }) {
  const { inteiro, centavos: c } = partesPreco(centavos);
  return (
    <span className={`preco preco--${tamanho}`}>
      <span className="preco__rs">R$</span>
      <span className="preco__inteiro">{inteiro}</span>
      <span className="preco__cent">,{c}</span>
    </span>
  );
}

/** Como o produto é vendido, em uma linha curta embaixo do nome. */
export function medidaDe(p: Pick<ProdutoLoja, 'unidade' | 'fracionavel'>): string {
  if (p.fracionavel) return 'Por peso, de ½ em ½ kg';
  const nome = UNIDADES[p.unidade].rotulo;
  return `Vendido por ${nome}`;
}

/**
 * Um produto na vitrine. Foto e nome abrem a janela do produto; "Adicionar" põe direto no carrinho
 * e vira o seletor de quantidade (Baymard: comprar da lista, sem ir à página do produto).
 */
export function CartaoProduto({ produto: p, prioridade = false }: { produto: ProdutoLoja; prioridade?: boolean }) {
  const { quantidadeNoCarrinho, mudar, abrirProduto } = useLoja();
  const qtd = quantidadeNoCarrinho(p.id);
  const esgotado = p.situacao === 'ESGOTADO';
  const apoio = apoioDoPreco(p);

  return (
    <li className={`produto ${esgotado ? 'produto--esgotado' : ''} ${qtd > 0 ? 'produto--no-carrinho' : ''}`}>
      <button type="button" className="produto__foto" onClick={() => abrirProduto(p)} aria-label={`Ver ${p.nome}`} tabIndex={-1}>
        <Foto nome={p.nome} url={p.fotoUrl} prioridade={prioridade} />
        {esgotado && <span className="produto__selo">Esgotado</span>}
      </button>
      <div className="produto__texto">
        <h3 className="produto__nome">
          <button type="button" onClick={() => abrirProduto(p)}>
            {p.nome}
          </button>
        </h3>
        <p className="produto__preco">
          <Preco centavos={p.precoCentavos} />
          <span className="produto__unidade">{porUnidade(p.unidade)}</span>
        </p>
        {apoio && <p className="produto__apoio">{apoio}</p>}
      </div>
      <div className="produto__acao">
        {esgotado ? (
          <button type="button" className="produto__adicionar produto__avise" onClick={() => abrirProduto(p)} aria-label={`Avise-me quando ${p.nome} chegar`}>
            Avise-me
          </button>
        ) : qtd > 0 ? (
          <Quantidade produto={p} milesimos={qtd} aoMudar={(d) => mudar(p, d)} variante="escura" />
        ) : (
          <button type="button" className="produto__adicionar" onClick={() => mudar(p, 1)} aria-label={`Adicionar ${p.nome} ao carrinho`}>
            <IconeMais tamanho={18} />
            Adicionar
          </button>
        )}
      </div>
    </li>
  );
}
