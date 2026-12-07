import { useState } from 'react';
import { totalItem } from '@frutas/dominio';
import { useLoja } from '../estado.tsx';
import { dinheiro, porUnidade, precoDe } from '../formatos.ts';
import { slugCategoria } from '../logica/busca.ts';
import { MAXIMO_POR_ITEM, passoDe, quantidadeInicial } from '../logica/carrinho.ts';
import type { ProdutoLoja } from '../logica/tipos.ts';
import { Preco } from './CartaoProduto.tsx';
import { Foto } from './Foto.tsx';
import { IconeBalanca, IconeFechar } from './Icones.tsx';
import { Janela } from './Janela.tsx';
import { Quantidade } from './Quantidade.tsx';

/** Janela do produto: foto grande, preço, quantidade e total estimado. */
export function DetalheProduto() {
  const { produtoAberto, fecharProduto } = useLoja();
  return (
    <Janela aberta={!!produtoAberto} aoFechar={fecharProduto} rotulo={produtoAberto?.nome ?? 'Produto'}>
      {produtoAberto && <Conteudo key={produtoAberto.id} p={produtoAberto} />}
    </Janela>
  );
}

function Conteudo({ p }: { p: ProdutoLoja }) {
  const { quantidadeNoCarrinho, definir, fecharProduto, abrirCarrinho, abrirProduto, catalogo } = useLoja();
  const parecidos = (catalogo?.produtos ?? []).filter((x) => x.categoria === p.categoria && x.id !== p.id && x.situacao === 'DISPONIVEL' && x.fotoUrl).slice(0, 4);
  const noCarrinho = quantidadeNoCarrinho(p.id);
  const [qtd, setQtd] = useState(noCarrinho || quantidadeInicial(p));
  const esgotado = p.situacao === 'ESGOTADO';
  const passo = passoDe(p);
  const total = totalItem({ unidade: p.unidade, quantidadeMilesimos: qtd, precoUnitarioCentavos: p.precoCentavos });

  function confirmar() {
    definir(p, qtd);
    fecharProduto();
  }

  return (
    <article className="detalhe">
      <button type="button" className="botao-icone detalhe__fechar" onClick={fecharProduto} aria-label="Fechar">
        <IconeFechar />
      </button>
      <div className="detalhe__foto">
        <Foto nome={p.nome} url={p.fotoUrl} prioridade />
      </div>
      <div className="detalhe__info">
        {p.categoria && (
          <a className="detalhe__categoria" href={`#/c/${slugCategoria(p.categoria)}`} onClick={fecharProduto}>
            {p.categoria}
          </a>
        )}
        <h2 className="detalhe__nome">{p.nome}</h2>
        <p className="detalhe__preco">
          <Preco centavos={p.precoCentavos} tamanho="g" />
          <span>{precoDe(p.unidade)}</span>
        </p>
        {p.descricao && <p className="detalhe__descricao">{p.descricao}</p>}
        {p.fracionavel && (
          <p className="detalhe__nota">
            <IconeBalanca tamanho={18} />
            <span>Vendido por peso. Na separação a loja pesa e acerta a diferença com você.</span>
          </p>
        )}

        {esgotado ? (
          <p className="aviso">Esgotado no momento. Volte mais tarde: a vitrine se atualiza sozinha.</p>
        ) : (
          <div className="detalhe__compra">
            <div className="detalhe__linha">
              <Quantidade
                produto={p}
                milesimos={qtd}
                aoMudar={(d) => setQtd((q) => Math.min(MAXIMO_POR_ITEM, Math.max(noCarrinho ? 0 : passo, q + d * passo)))}
              />
              <p className="detalhe__total">
                <small>{p.fracionavel ? 'Total estimado' : 'Total'}</small>
                <strong>{dinheiro(total)}</strong>
              </p>
            </div>
            {qtd === 0 ? (
              <button type="button" className="botao botao--largo botao--perigo" onClick={confirmar}>
                Tirar do carrinho
              </button>
            ) : (
              <button type="button" className="botao botao--largo" onClick={confirmar}>
                {noCarrinho ? 'Atualizar carrinho' : 'Adicionar ao carrinho'}
              </button>
            )}
            {noCarrinho > 0 && (
              <button
                type="button"
                className="link"
                onClick={() => {
                  fecharProduto();
                  abrirCarrinho();
                }}
              >
                Ver carrinho
              </button>
            )}
          </div>
        )}

        {parecidos.length > 0 && (
          <section className="parecidos" aria-labelledby="parecidos-titulo">
            <h3 id="parecidos-titulo">Da mesma categoria</h3>
            <ul>
              {parecidos.map((x) => (
                <li key={x.id}>
                  <button type="button" onClick={() => abrirProduto(x)}>
                    <span className="parecidos__foto">
                      <Foto nome={x.nome} url={x.fotoUrl} />
                    </span>
                    <span className="parecidos__nome">{x.nome}</span>
                    <span className="parecidos__preco">
                      {dinheiro(x.precoCentavos)}
                      {porUnidade(x.unidade)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </article>
  );
}
