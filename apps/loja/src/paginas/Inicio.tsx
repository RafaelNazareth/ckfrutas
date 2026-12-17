import { Fragment, useEffect, useMemo, useState } from "react";
import { Banners, type Banner } from "../componentes/Banners.tsx";
import { DISTANCIA_PADRAO_ENTREGA_KM } from "@frutas/dominio";
import { Preco } from "../componentes/CartaoProduto.tsx";
import { Foto } from "../componentes/Foto.tsx";
import {
  IconeBalanca,
  IconeEntrega,
  IconeLoja,
  IconeMais,
  IconePix,
  IconeRepetir,
  IconeSeta,
} from "../componentes/Icones.tsx";
import { Prateleira } from "../componentes/Prateleira.tsx";
import { Quantidade } from "../componentes/Quantidade.tsx";
import { useLoja } from "../estado.tsx";
import { dataHora, dinheiro, porUnidade } from "../formatos.ts";
import { corredores, slugCategoria } from "../logica/busca.ts";
import { apoioDoPreco } from "../logica/preco.ts";
import { taxaPrevista } from "../logica/pedido.ts";
import { itensParaGuardar, type ItemGuardado } from "../logica/repetir.ts";
import type { ProdutoLoja } from "../logica/tipos.ts";
import {
  LOJA,
  linkWhatsAppLoja,
  opcoesDoSite,
  textoPagamento,
} from "../loja.ts";
import { servico } from "../servico.ts";

/**
 * Produtos de vitrine da capa (código curto), em ordem de preferência. Só entram se estiverem à venda e com foto.
 * Quando a loja quiser escolher o destaque da semana pela retaguarda, isto vira um campo do produto.
 */
const CAPA_PREFERIDOS = [9, 10, 7, 11, 1, 3];
/** Foto que representa cada categoria no bloco "Compre por categoria" (código curto), se houver. */
const FOTO_DA_CATEGORIA = [1, 10, 30, 33, 20, 22, 40, 41];

function vistosos(produtos: readonly ProdutoLoja[]): ProdutoLoja[] {
  const comFoto = produtos.filter(
    (p) => p.fotoUrl && p.situacao === "DISPONIVEL",
  );
  const preferidos = CAPA_PREFERIDOS.map((c) =>
    comFoto.find((p) => p.codigoCurto === c),
  ).filter((p): p is ProdutoLoja => !!p);
  return [...preferidos, ...comFoto.filter((p) => !preferidos.includes(p))];
}

export function PaginaInicio() {
  const { catalogo, erro } = useLoja();
  const grupos = useMemo(
    () => (catalogo ? corredores(catalogo.produtos, catalogo.categorias) : []),
    [catalogo],
  );
  const capa = useMemo(
    () => (catalogo ? vistosos(catalogo.produtos).slice(0, 8) : []),
    [catalogo],
  );
  const primeira = catalogo?.categorias[0] ?? null;
  const banners = useMemo(
    () => montarBanners(capa, primeira),
    [capa, primeira],
  );

  if (erro && !catalogo) return <ErroCatalogo />;

  return (
    <>
      <h1 className="visualmente-oculto">
        {LOJA.nome}: frutas, legumes e verduras com retirada na loja ou entrega
      </h1>
      {!catalogo ? (
        <div
          className="banners banners--carregando esqueleto"
          aria-hidden="true"
        />
      ) : (
        <Banners banners={banners} />
      )}
      <Garantias />

      {!catalogo ? (
        <Esqueleto />
      ) : (
        <>
          <Categorias grupos={grupos} />
          <PecaDeNovo />
          {grupos.map((g, i) => (
            <Fragment key={g.categoria}>
              <section className="secao" aria-labelledby={`prat-${i}`}>
                <header className="secao__cabeca">
                  <h2 id={`prat-${i}`}>{g.categoria}</h2>
                  <a
                    className="secao__mais"
                    href={`#/c/${slugCategoria(g.categoria)}`}
                  >
                    Ver todos ({g.produtos.length})
                    <IconeSeta tamanho={16} />
                  </a>
                </header>
                <Prateleira
                  produtos={g.produtos}
                  rotulo={g.categoria}
                  prioridade={i === 0}
                />
              </section>
              {i === Math.min(1, grupos.length - 1) && <Atacado />}
            </Fragment>
          ))}
        </>
      )}

      <ComoFunciona />
      <Perguntas />
    </>
  );
}

// ---------- banners da capa ----------

function irParaAtacado() {
  const alvo = document.getElementById("atacado");
  if (!alvo) return;
  const reduzir = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  alvo.scrollIntoView({
    behavior: reduzir ? "auto" : "smooth",
    block: "start",
  });
  alvo.focus({ preventScroll: true });
}

function montarBanners(capa: ProdutoLoja[], primeira: string | null): Banner[] {
  const [destaque, ...resto] = capa;
  const banners: Banner[] = [];
  if (destaque) {
    banners.push({
      id: "destaque",
      rotulo: `Destaque da semana: ${destaque.nome}`,
      tema: "ouro",
      conteudo: <BannerDestaque p={destaque} primeira={primeira} />,
    });
  }
  banners.push({
    id: "receber",
    rotulo: "Retire grátis ou receba em casa",
    tema: "claro",
    conteudo: (
      <>
        <div className="banner__texto">
          <p className="banner__chamada">Compre pelo site</p>
          <h2 className="banner__titulo">
            Retire grátis na loja ou receba por{" "}
            {dinheiro(taxaPrevista("ENTREGA"))}
          </h2>
          <p className="banner__sub">
            Monte o pedido, pague com {textoPagamento()} e a equipe avisa no
            WhatsApp quando estiver pronto.
          </p>
          <div className="banner__botoes">
            <a
              className="botao botao--grande"
              href={primeira ? `#/c/${slugCategoria(primeira)}` : "#/"}
            >
              Começar a comprar
            </a>
            <a className="botao botao--grande botao--secundario" href="#/sobre">
              Como funciona
            </a>
          </div>
        </div>
        <div className="banner__mosaico" aria-hidden="true">
          {resto.slice(0, 4).map((p) => (
            <span key={p.id}>
              <Foto nome={p.nome} url={p.fotoUrl} />
            </span>
          ))}
        </div>
      </>
    ),
  });
  banners.push({
    id: "atacado",
    rotulo: "Atacado para comércios",
    tema: "preto",
    conteudo: (
      <>
        <div className="banner__texto">
          <p className="banner__chamada">Atacado {LOJA.nome}</p>
          <h2 className="banner__titulo">
            Compra para restaurante, lanchonete ou mercado?
          </h2>
          <p className="banner__sub">
            Caixa fechada com preço de atacado e conta semanal para clientes
            cadastrados.
          </p>
          <div className="banner__botoes">
            <button
              type="button"
              className="botao botao--grande botao--ouro"
              onClick={irParaAtacado}
            >
              Saiba como comprar no atacado
            </button>
          </div>
        </div>
        <div className="banner__caixas" aria-hidden="true">
          {resto.slice(4, 7).map((p) => (
            <span key={p.id}>
              <Foto nome={p.nome} url={p.fotoUrl} />
            </span>
          ))}
        </div>
      </>
    ),
  });
  return banners;
}

/** O destaque da semana: foto grande, preço de plaquinha e o botão de compra ali mesmo. */
function BannerDestaque({
  p,
  primeira,
}: {
  p: ProdutoLoja;
  primeira: string | null;
}) {
  const { quantidadeNoCarrinho, mudar, abrirProduto } = useLoja();
  const qtd = quantidadeNoCarrinho(p.id);
  const apoio = apoioDoPreco(p);
  return (
    <>
      <div className="banner__texto">
        <p className="banner__chamada">Destaque da semana</p>
        <h2 className="banner__titulo">{p.nome}</h2>
        <p className="banner__preco">
          <Preco centavos={p.precoCentavos} tamanho="g" />
          <span>{porUnidade(p.unidade)}</span>
        </p>
        {apoio && (
          <p className="banner__sub">
            {apoio}. O peso é conferido na separação.
          </p>
        )}
        <div className="banner__botoes">
          {qtd > 0 ? (
            <Quantidade
              produto={p}
              milesimos={qtd}
              aoMudar={(d) => mudar(p, d)}
              variante="escura"
            />
          ) : (
            <button
              type="button"
              className="botao botao--grande"
              onClick={() => mudar(p, 1)}
            >
              <IconeMais tamanho={18} /> Adicionar ao carrinho
            </button>
          )}
          {primeira && (
            <a
              className="botao botao--grande botao--secundario"
              href={`#/c/${slugCategoria(primeira)}`}
            >
              Ver {primeira.toLowerCase()}
            </a>
          )}
        </div>
      </div>
      <button
        type="button"
        className="banner__foto"
        onClick={() => abrirProduto(p)}
        aria-label={`Ver ${p.nome}`}
        tabIndex={-1}
      >
        <Foto nome={p.nome} url={p.fotoUrl} prioridade />
      </button>
    </>
  );
}

function Garantias() {
  return (
    <ul className="garantias" aria-label="Vantagens de comprar pelo site">
      <li>
        <IconeLoja tamanho={26} />
        <span>
          <strong>Retirada grátis</strong>
          Pronto para retirar na loja
        </span>
      </li>
      <li>
        <IconeEntrega tamanho={26} />
        <span>
          <strong>Entrega por {dinheiro(taxaPrevista("ENTREGA"))}</strong>
          Até {DISTANCIA_PADRAO_ENTREGA_KM} km da loja
        </span>
      </li>
      <li>
        <IconePix tamanho={26} />
        <span>
          <strong>{textoPagamento()}</strong>
          Pagamento seguro pelo site
        </span>
      </li>
      <li>
        <IconeBalanca tamanho={26} />
        <span>
          <strong>Peso conferido</strong>
          Cada item pesado na separação
        </span>
      </li>
    </ul>
  );
}

// ---------- categorias ----------

function Categorias({
  grupos,
}: {
  grupos: { categoria: string; produtos: ProdutoLoja[] }[];
}) {
  if (grupos.length < 2) return null;
  return (
    <section
      className="secao secao--categorias"
      aria-labelledby="categorias-titulo"
    >
      <header className="secao__cabeca">
        <h2 id="categorias-titulo">Departamentos</h2>
      </header>
      <ul className="categorias">
        {grupos.map((g) => {
          const comFoto = g.produtos.filter((p) => p.fotoUrl);
          const capa =
            FOTO_DA_CATEGORIA.map((c) =>
              comFoto.find((p) => p.codigoCurto === c),
            ).find(Boolean) ?? comFoto[0];
          return (
            <li key={g.categoria}>
              <a
                className="categoria"
                href={`#/c/${slugCategoria(g.categoria)}`}
              >
                <span className="categoria__foto">
                  {capa && <Foto nome={capa.nome} url={capa.fotoUrl} />}
                </span>
                <strong>{g.categoria}</strong>
                <small>
                  {g.produtos.length}{" "}
                  {g.produtos.length === 1 ? "produto" : "produtos"}
                </small>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---------- peça de novo ----------

/**
 * Último pedido feito neste aparelho, com um toque para pôr tudo de volta no carrinho (preço de hoje).
 * Os itens vêm do aparelho; pedidos guardados antes de 08/12/2026 não têm itens e são buscados no servidor.
 */
function PecaDeNovo() {
  const { pedidos, repetir, fotoDe } = useLoja();
  const ultimo = pedidos[0];
  const [doServidor, setDoServidor] = useState<ItemGuardado[] | null>(null);
  const itens = ultimo?.itens ?? doServidor;

  useEffect(() => {
    if (!ultimo || ultimo.itens) return;
    let vivo = true;
    servico
      .pedido(ultimo.codigo)
      .then(
        (r) =>
          vivo && setDoServidor(r ? itensParaGuardar(r.pedido.itens) : null),
      )
      .catch(() => vivo && setDoServidor(null));
    return () => {
      vivo = false;
    };
  }, [ultimo]);

  if (!ultimo || !itens?.length) return null;
  return (
    <section className="secao" aria-labelledby="denovo-titulo">
      <div className="denovo">
        <div className="denovo__texto">
          <h2 id="denovo-titulo">Peça de novo</h2>
          <p>
            Pedido nº {ultimo.numero}, de {dataHora(ultimo.criadoEm)}:{" "}
            {itens.length} {itens.length === 1 ? "item" : "itens"}.
          </p>
        </div>
        <ul className="denovo__fotos" aria-label="Itens do último pedido">
          {itens.slice(0, 6).map((i) => (
            <li key={i.produtoId} title={i.nome}>
              <Foto nome={i.nome} url={fotoDe(i.produtoId)} />
            </li>
          ))}
          {itens.length > 6 && (
            <li className="denovo__mais">+{itens.length - 6}</li>
          )}
        </ul>
        <div className="denovo__acoes">
          <button
            type="button"
            className="botao"
            onClick={() => repetir(itens)}
          >
            <IconeRepetir tamanho={18} /> Pedir de novo
          </button>
          <a className="link" href={`#/pedido/${ultimo.codigo}`}>
            Ver pedido
          </a>
        </div>
      </div>
    </section>
  );
}

// ---------- como funciona, atacado, perguntas ----------

function ComoFunciona() {
  return (
    <section className="secao como" aria-labelledby="como-titulo">
      <header className="secao__cabeca">
        <h2 id="como-titulo">Como funciona</h2>
      </header>
      <ol className="como__passos">
        <li>
          <strong>Monte o pedido</strong>
          <span>
            Itens por quilo vão de meio em meio quilo; os outros, por unidade,
            bandeja ou dúzia.
          </span>
        </li>
        <li>
          <strong>Pague pelo site</strong>
          <span>
            {textoPagamento()}. Os produtos ficam guardados por{" "}
            {LOJA.prazoReservaMinutos} minutos esperando o pagamento.
          </span>
        </li>
        <li>
          <strong>A equipe separa e pesa</strong>
          <span>
            Cada item é escolhido e pesado. Se o peso mudar, a loja acerta a
            diferença com você.
          </span>
        </li>
        <li>
          <strong>Retire ou receba</strong>
          <span>
            Você recebe a mensagem no WhatsApp quando estiver pronto ou a
            caminho.
          </span>
        </li>
      </ol>
    </section>
  );
}

function Atacado() {
  const whats = linkWhatsAppLoja(
    "Olá! Quero comprar no atacado para o meu comércio.",
  );
  return (
    <section
      className="atacado"
      id="atacado"
      tabIndex={-1}
      aria-labelledby="atacado-titulo"
    >
      <div className="atacado__texto">
        <h2 id="atacado-titulo">
          Compra para restaurante, lanchonete ou mercado?
        </h2>
        <p>
          A {LOJA.nome} é distribuidora. Comércios compram por caixa, com preço
          de atacado e conta semanal para clientes cadastrados.
        </p>
        {whats ? (
          <a
            className="botao botao--ouro botao--grande"
            href={whats}
            target="_blank"
            rel="noreferrer"
          >
            Falar com o atacado no WhatsApp
          </a>
        ) : (
          <p className="atacado__nota">
            Para abrir seu cadastro de atacado, fale com a equipe na loja.
          </p>
        )}
      </div>
      <img
        className="atacado__marca"
        src="./logo-ck-frutas.svg"
        alt=""
        width="220"
        height="96"
        loading="lazy"
      />
    </section>
  );
}

function Perguntas() {
  const taxa = dinheiro(taxaPrevista("ENTREGA"));
  const itens: [string, string][] = [
    [
      "Como funciona o preço dos itens por quilo?",
      "O valor no carrinho é uma estimativa. Na separação a equipe pesa cada item e acerta a diferença com você, para mais ou para menos.",
    ],
    [
      "Quanto custa a entrega?",
      `A entrega custa ${taxa} para endereços até ${DISTANCIA_PADRAO_ENTREGA_KM} km da loja. A loja confere o endereço e avisa se precisar ajustar. Retirar na loja é grátis.`,
    ],
    [
      "Quais as formas de pagamento?",
      opcoesDoSite().cartao
        ? "Pix, com aprovação na hora, ou cartão de crédito em até 12x. Os dados do cartão são digitados na página segura de pagamento e nunca passam pela loja."
        : "Pix pelo QR Code ou pelo código copia e cola, com o valor exato do pedido. A loja confere o recebimento e confirma o pedido.",
    ],
    [
      "E se um produto acabar?",
      "A vitrine mostra o estoque da loja em tempo real. O que acaba aparece como “Esgotado no momento” e não entra no carrinho.",
    ],
    [
      "Como acompanho meu pedido?",
      "Depois de pagar, a página do pedido mostra cada etapa. Ela fica salva em “Meus pedidos” neste aparelho, e a loja também avisa pelo WhatsApp.",
    ],
  ];
  return (
    <section className="secao perguntas" aria-labelledby="perguntas-titulo">
      <header className="secao__cabeca">
        <h2 id="perguntas-titulo">Perguntas frequentes</h2>
      </header>
      <div className="perguntas__lista">
        {itens.map(([p, r]) => (
          <details key={p}>
            <summary>{p}</summary>
            <p>{r}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

// ---------- estados ----------

export function ErroCatalogo() {
  const { recarregarCatalogo } = useLoja();
  return (
    <section className="estado">
      <h1>Não conseguimos carregar os produtos</h1>
      <p>Confira sua internet e tente de novo.</p>
      <button
        type="button"
        className="botao"
        onClick={() => void recarregarCatalogo()}
      >
        Tentar de novo
      </button>
    </section>
  );
}

export function Esqueleto() {
  return (
    <div className="secao" aria-busy="true" aria-label="Carregando produtos">
      <div className="esqueleto esqueleto--titulo" />
      <ul className="grade">
        {Array.from({ length: 5 }, (_, i) => (
          <li key={i} className="produto produto--esqueleto">
            <div className="esqueleto esqueleto--foto" />
            <div className="esqueleto esqueleto--linha" />
            <div className="esqueleto esqueleto--linha esqueleto--curta" />
          </li>
        ))}
      </ul>
    </div>
  );
}
