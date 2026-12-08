import { useMemo } from 'react';
import { useLoja } from '../estado.tsx';
import { dinheiro, porUnidade, precoDe } from '../formatos.ts';
import { sugestoesParaCarrinho } from '../logica/carrinho.ts';
import { taxaPrevista } from '../logica/pedido.ts';
import { irPara } from '../rota.ts';
import { AvisoRepeticao } from './AvisoRepeticao.tsx';
import { Foto } from './Foto.tsx';
import { IconeEntrega, IconeFechar, IconeLoja, IconeMais, IconeSacola } from './Icones.tsx';
import { Janela } from './Janela.tsx';
import { Quantidade } from './Quantidade.tsx';

/** Carrinho em gaveta lateral (no celular, ocupa a tela). Abre pelo botão do topo ou pela barra de baixo. */
export function GavetaCarrinho() {
  const { carrinhoAberto, fecharCarrinho, linhas, subtotalCentavos, mudar, esvaziar, saiuDoCarrinho, abrirProduto, catalogo, carrinho } = useLoja();
  const leve = useMemo(() => (catalogo ? sugestoesParaCarrinho(catalogo.produtos, carrinho, 6) : []), [catalogo, carrinho]);
  const temPeso = linhas.some((l) => l.produto.fracionavel);
  const n = linhas.length;

  return (
    <Janela aberta={carrinhoAberto} aoFechar={fecharCarrinho} rotulo="Seu carrinho" lado="direita">
      <div className="gaveta">
        <header className="gaveta__topo">
          <h2>
            Seu carrinho {n > 0 && <span className="gaveta__contagem">{n === 1 ? '1 item' : `${n} itens`}</span>}
          </h2>
          <button type="button" className="botao-icone" onClick={fecharCarrinho} aria-label="Fechar carrinho">
            <IconeFechar />
          </button>
        </header>

        {saiuDoCarrinho.length > 0 && <p className="aviso aviso--erro gaveta__aviso">Esgotou e saiu do carrinho: {saiuDoCarrinho.join(', ')}.</p>}
        <AvisoRepeticao />

        {n === 0 ? (
          <div className="gaveta__vazia">
            <span className="gaveta__vazia-icone">
              <IconeSacola tamanho={34} />
            </span>
            <p>
              <strong>Seu carrinho está vazio</strong>
              Toque no + das frutas para começar.
            </p>
            <button type="button" className="botao" onClick={fecharCarrinho}>
              Ver produtos
            </button>
          </div>
        ) : (
          <>
            <div className="gaveta__rolagem">
            <div className="gaveta__receber">
              <p>
                <IconeLoja tamanho={18} /> <span>Retirada na loja</span> <strong>Grátis</strong>
              </p>
              <p>
                <IconeEntrega tamanho={18} /> <span>Entrega no endereço</span> <strong>{dinheiro(taxaPrevista('ENTREGA'))}</strong>
              </p>
            </div>
            <ul className="gaveta__itens">
              {linhas.map((l) => (
                <li key={l.produto.id} className="item">
                  <button
                    type="button"
                    className="item__foto"
                    onClick={() => {
                      fecharCarrinho();
                      abrirProduto(l.produto);
                    }}
                    aria-label={`Ver ${l.produto.nome}`}
                  >
                    <Foto nome={l.produto.nome} url={l.produto.fotoUrl} />
                  </button>
                  <div className="item__texto">
                    <strong>{l.produto.nome}</strong>
                    <span>
                      {dinheiro(l.produto.precoCentavos)} {precoDe(l.produto.unidade)}
                    </span>
                  </div>
                  <strong className="item__valor">{dinheiro(l.totalCentavos)}</strong>
                  <div className="item__qtd">
                    <Quantidade produto={l.produto} milesimos={l.quantidadeMilesimos} aoMudar={(d) => mudar(l.produto, d)} />
                  </div>
                </li>
              ))}
            </ul>
            {leve.length > 0 && (
              <section className="leve" aria-labelledby="leve-titulo">
                <h3 id="leve-titulo">Leve também</h3>
                <ul>
                  {leve.map((p) => (
                    <li key={p.id}>
                      <span className="leve__foto">
                        <Foto nome={p.nome} url={p.fotoUrl} />
                      </span>
                      <span className="leve__nome">{p.nome}</span>
                      <span className="leve__preco">
                        {dinheiro(p.precoCentavos)}
                        <small>{porUnidade(p.unidade)}</small>
                      </span>
                      <button type="button" className="leve__mais" onClick={() => mudar(p, 1)} aria-label={`Adicionar ${p.nome}`}>
                        <IconeMais tamanho={18} />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            </div>
            <footer className="gaveta__rodape">
              <p className="gaveta__subtotal">
                <span>Subtotal</span>
                <strong>{dinheiro(subtotalCentavos)}</strong>
              </p>
              {temPeso && <p className="nota">Itens por quilo têm valor estimado. O valor final sai na pesagem.</p>}
              <button
                type="button"
                className="botao botao--largo"
                onClick={() => {
                  fecharCarrinho();
                  irPara('/finalizar');
                }}
              >
                Finalizar pedido
              </button>
              <div className="gaveta__acoes">
                <button type="button" className="link" onClick={fecharCarrinho}>
                  Continuar comprando
                </button>
                <button type="button" className="link link--perigo" onClick={esvaziar}>
                  Esvaziar carrinho
                </button>
              </div>
            </footer>
          </>
        )}
      </div>
    </Janela>
  );
}
