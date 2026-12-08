import { useEffect, useRef } from "react";
import { BotaoTema } from "./componentes/BotaoTema.tsx";
import { Busca } from "./componentes/Busca.tsx";
import { DetalheProduto } from "./componentes/DetalheProduto.tsx";
import { GavetaCarrinho } from "./componentes/GavetaCarrinho.tsx";
import {
  IconeBusca,
  IconeCasa,
  IconeCheck,
  IconeConversa,
  IconeGrade,
  IconeLoja,
  IconeRecibo,
  IconeSacola,
} from "./componentes/Icones.tsx";
import { useLoja } from "./estado.tsx";
import { dinheiro } from "./formatos.ts";
import { slugCategoria } from "./logica/busca.ts";
import { taxaPrevista } from "./logica/pedido.ts";
import { LOJA, linkWhatsAppLoja, opcoesDoSite } from "./loja.ts";
import { PaginaFinalizar } from "./paginas/Finalizar.tsx";
import { PaginaInicio } from "./paginas/Inicio.tsx";
import { PaginaBusca, PaginaCategoria } from "./paginas/Lista.tsx";
import { PaginaPedido } from "./paginas/Pedido.tsx";
import { PaginaPedidos } from "./paginas/Pedidos.tsx";
import { PaginaSobre } from "./paginas/Sobre.tsx";
import { useRota, type Rota } from "./rota.ts";
import { MODO_DEMONSTRACAO } from "./servico.ts";

function titulo(r: Rota): string {
  switch (r.nome) {
    case "inicio":
      return "Frutas, legumes e verduras";
    case "finalizar":
      return "Finalizar pedido";
    case "pedido":
      return "Seu pedido";
    case "pedidos":
      return "Meus pedidos";
    case "sobre":
      return "Como funciona";
    case "categoria":
      return "Categoria";
    case "busca":
      return `Busca: ${r.termo}`;
  }
}

/** Páginas de compra (vitrine): nelas aparece a barra "Ver carrinho" no celular. */
const DE_COMPRA = new Set<Rota["nome"]>(["inicio", "categoria", "busca"]);

export function App() {
  const rota = useRota();
  const {
    quantidadeItens,
    subtotalCentavos,
    pedidos,
    abrirCarrinho,
    catalogo,
    aviso,
  } = useLoja();
  const busca = useRef<HTMLInputElement>(null);

  const tituloPagina = titulo(rota);
  useEffect(() => {
    document.title = `${tituloPagina} | CK Frutas`;
  }, [tituloPagina]);

  // Link antigo #/carrinho: abre a gaveta por cima da vitrine.
  useEffect(() => {
    if (window.location.hash.replace(/^#\/?/, "") === "carrinho") {
      window.history.replaceState(null, "", "#/");
      abrirCarrinho();
    }
  }, [rota.nome, abrirCarrinho]);

  const whats = linkWhatsAppLoja("Olá! Vim pelo site da CK Frutas.");
  const categoriaAtual = rota.nome === "categoria" ? rota.slug : null;
  const naCompra = DE_COMPRA.has(rota.nome);

  return (
    <div className="pagina">
      <a
        className="pular"
        href="#conteudo"
        onClick={(e) => (
          e.preventDefault(),
          document.getElementById("conteudo")?.focus()
        )}
      >
        Pular para o conteúdo
      </a>

      {MODO_DEMONSTRACAO && (
        <div className="faixa">
          <p className="faixa__demo">Loja de demonstração: nada é cobrado</p>
        </div>
      )}

      <header className="topo">
        <div className="topo__faixa">
          <a
            className="topo__marca"
            href="#/"
            aria-label="CK Frutas, página inicial"
          >
            <img src="./logo-ck-frutas.svg" alt="" width="150" height="66" />
          </a>

          <Busca ref={busca} />

          <a className="topo__receber" href="#/sobre">
            <IconeLoja tamanho={26} />
            <span>
              <small>
                {LOJA.endereco
                  ? `Retire grátis: ${LOJA.endereco}`
                  : "Retire grátis na loja"}
              </small>
              <strong>ou receba por {dinheiro(taxaPrevista("ENTREGA"))}</strong>
            </span>
          </a>

          <nav className="topo__acoes" aria-label="Sua conta">
            <BotaoTema />
            {pedidos.length > 0 && (
              <a
                className="topo__link"
                href="#/pedidos"
                aria-current={rota.nome === "pedidos" ? "page" : undefined}
              >
                <IconeRecibo tamanho={22} />
                <span>Meus pedidos</span>
              </a>
            )}
            <button
              type="button"
              className="topo__carrinho"
              onClick={abrirCarrinho}
              aria-label={`Abrir carrinho, ${quantidadeItens} ${quantidadeItens === 1 ? "item" : "itens"}, ${dinheiro(subtotalCentavos)}`}
            >
              <span className="topo__sacola">
                <IconeSacola tamanho={24} />
                {quantidadeItens > 0 && (
                  <span key={quantidadeItens} className="topo__contagem">
                    {quantidadeItens}
                  </span>
                )}
              </span>
              <span className="topo__carrinho-texto">
                <small>Carrinho</small>
                <strong>{dinheiro(subtotalCentavos)}</strong>
              </span>
            </button>
          </nav>
        </div>

        {catalogo && (
          <nav className="departamentos" aria-label="Departamentos">
            <ul>
              <li className="departamentos__todos">
                <a
                  href="#/"
                  aria-current={rota.nome === "inicio" ? "page" : undefined}
                >
                  <IconeGrade tamanho={20} />
                  Departamentos
                </a>
              </li>
              {catalogo.categorias.map((c) => (
                <li key={c}>
                  <a
                    href={`#/c/${slugCategoria(c)}`}
                    aria-current={
                      categoriaAtual === slugCategoria(c) ? "page" : undefined
                    }
                  >
                    {c}
                  </a>
                </li>
              ))}
              <li className="departamentos__direita">
                <a
                  href="#/sobre"
                  aria-current={rota.nome === "sobre" ? "page" : undefined}
                >
                  Como funciona
                </a>
              </li>
            </ul>
          </nav>
        )}
      </header>

      <main
        className={`conteudo conteudo--${rota.nome}`}
        id="conteudo"
        tabIndex={-1}
      >
        {rota.nome === "inicio" && <PaginaInicio />}
        {rota.nome === "categoria" && (
          <PaginaCategoria key={rota.slug} slug={rota.slug} />
        )}
        {rota.nome === "busca" && (
          <PaginaBusca key={rota.termo} termo={rota.termo} />
        )}
        {rota.nome === "finalizar" && <PaginaFinalizar />}
        {rota.nome === "pedido" && (
          <PaginaPedido key={rota.codigo} codigo={rota.codigo} />
        )}
        {rota.nome === "pedidos" && <PaginaPedidos />}
        {rota.nome === "sobre" && <PaginaSobre />}
      </main>

      <footer className="rodape">
        <div className="rodape__grade">
          <div className="rodape__marca">
            <img
              src="./logo-ck-frutas.svg"
              alt="CK Frutas"
              width="220"
              height="96"
              loading="lazy"
            />
            <p>{LOJA.descricao}. Varejo pelo site e atacado para comércios.</p>
          </div>
          <nav aria-label="Produtos">
            <h2>Produtos</h2>
            <ul>
              {catalogo?.categorias.map((c) => (
                <li key={c}>
                  <a href={`#/c/${slugCategoria(c)}`}>{c}</a>
                </li>
              ))}
            </ul>
          </nav>
          <nav aria-label="Ajuda">
            <h2>Ajuda</h2>
            <ul>
              <li>
                <a href="#/sobre">Como funciona</a>
              </li>
              <li>
                <a href="#/sobre">Entrega e retirada</a>
              </li>
              <li>
                <a href="#/pedidos">Meus pedidos</a>
              </li>
              <li>
                <a href="#/sobre">Privacidade</a>
              </li>
            </ul>
          </nav>
          <div>
            <h2>
              {whats || LOJA.endereco || LOJA.horario ? "Loja" : "Pagamento"}
            </h2>
            <ul>
              {LOJA.endereco && <li>{LOJA.endereco}</li>}
              {LOJA.horario && <li>{LOJA.horario}</li>}
              {whats && (
                <li>
                  <a href={whats} target="_blank" rel="noreferrer">
                    Falar no WhatsApp
                  </a>
                </li>
              )}
              <li className="rodape__selos">
                <span>Pix</span>
                {opcoesDoSite().cartao && (
                  <>
                    <span>Crédito</span>
                    <span>Débito</span>
                  </>
                )}
              </li>
              {opcoesDoSite().cartao && (
                <li className="rodape__seguro">
                  <IconeCheck tamanho={16} /> Cartão digitado na página segura
                  do banco
                </li>
              )}
            </ul>
          </div>
        </div>
        <p className="rodape__fim">
          © {new Date().getFullYear()} {LOJA.nome}
          {LOJA.cnpj && <>. CNPJ {LOJA.cnpj}</>}. Fotos de demonstração:{" "}
          <a href="#/sobre">créditos</a>.
        </p>
      </footer>

      {quantidadeItens > 0 && naCompra && (
        <button
          type="button"
          className="barra-carrinho"
          onClick={abrirCarrinho}
        >
          <span className="barra-carrinho__qtd">{quantidadeItens}</span>
          <span>Ver carrinho</span>
          <strong>{dinheiro(subtotalCentavos)}</strong>
        </button>
      )}

      <nav className="abas" aria-label="Atalhos">
        <a href="#/" aria-current={rota.nome === "inicio" ? "page" : undefined}>
          <IconeCasa tamanho={22} />
          Início
        </a>
        <button
          type="button"
          onClick={() => {
            window.scrollTo({ top: 0 });
            busca.current?.focus();
          }}
        >
          <IconeBusca tamanho={22} />
          Buscar
        </button>
        <a
          href="#/pedidos"
          aria-current={
            rota.nome === "pedidos" || rota.nome === "pedido"
              ? "page"
              : undefined
          }
        >
          <IconeRecibo tamanho={22} />
          Pedidos
        </a>
        <button type="button" onClick={abrirCarrinho}>
          <span className="abas__sacola">
            <IconeSacola tamanho={22} />
            {quantidadeItens > 0 && (
              <span className="abas__contagem">{quantidadeItens}</span>
            )}
          </span>
          Carrinho
        </button>
      </nav>

      {whats && (
        <a
          className="whats-flutuante"
          href={whats}
          target="_blank"
          rel="noreferrer"
          aria-label="Falar com a loja no WhatsApp"
        >
          <IconeConversa tamanho={28} />
        </a>
      )}

      <div className="aviso-flutuante" role="status" aria-live="polite">
        {aviso && (
          <p key={aviso.id}>
            <IconeCheck tamanho={18} />
            {aviso.texto}
          </p>
        )}
      </div>

      <GavetaCarrinho />
      <DetalheProduto />
    </div>
  );
}
