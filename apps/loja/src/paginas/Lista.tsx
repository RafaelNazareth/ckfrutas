import { useMemo, useState, type ReactNode } from 'react';
import { CartaoProduto } from '../componentes/CartaoProduto.tsx';
import { IconeSeta } from '../componentes/Icones.tsx';
import { useLoja } from '../estado.tsx';
import { categoriaDoSlug, filtrarProdutos, ordenarProdutos, ROTULO_ORDEM, slugCategoria, type Ordem } from '../logica/busca.ts';
import type { ProdutoLoja } from '../logica/tipos.ts';
import { Esqueleto, ErroCatalogo } from './Inicio.tsx';

/** Página de uma categoria: #/c/frutas */
export function PaginaCategoria({ slug }: { slug: string }) {
  const { catalogo, erro } = useLoja();
  if (erro && !catalogo) return <ErroCatalogo />;
  if (!catalogo) return <Esqueleto />;
  const categoria = categoriaDoSlug(slug, catalogo.categorias);
  if (!categoria) {
    return (
      <section className="estado">
        <h1>Categoria não encontrada</h1>
        <p>Ela pode ter mudado de nome. Veja todas as categorias na página inicial.</p>
        <a className="botao" href="#/">
          Ir para o início
        </a>
      </section>
    );
  }
  const produtos = catalogo.produtos.filter((p) => p.categoria === categoria);
  return (
    <Lista
      migalha={categoria}
      titulo={categoria}
      produtos={produtos}
      atalhos={
        <nav className="atalhos" aria-label="Outras categorias">
          {catalogo.categorias.map((c) => (
            <a key={c} href={`#/c/${slugCategoria(c)}`} aria-current={c === categoria ? 'page' : undefined}>
              {c}
            </a>
          ))}
        </nav>
      }
    />
  );
}

/** Resultados da busca: #/busca/<termo> */
export function PaginaBusca({ termo }: { termo: string }) {
  const { catalogo, erro } = useLoja();
  if (erro && !catalogo) return <ErroCatalogo />;
  if (!catalogo) return <Esqueleto />;
  const produtos = filtrarProdutos(catalogo.produtos, termo, null);
  if (produtos.length === 0) {
    return (
      <section className="estado">
        <h1>Nada encontrado para “{termo}”</h1>
        <p>Confira a escrita ou tente um nome mais curto, como “banana”, “tomate” ou “ovos”.</p>
        <div className="estado__atalhos">
          {catalogo.categorias.map((c) => (
            <a key={c} className="botao botao--secundario" href={`#/c/${slugCategoria(c)}`}>
              {c}
            </a>
          ))}
        </div>
      </section>
    );
  }
  return <Lista migalha="Busca" titulo={`Resultados para “${termo}”`} produtos={produtos} />;
}

function Lista({ migalha, titulo, produtos, atalhos }: { migalha: string; titulo: string; produtos: ProdutoLoja[]; atalhos?: ReactNode }) {
  const [ordem, setOrdem] = useState<Ordem>('relevancia');
  const [soDisponiveis, setSoDisponiveis] = useState(false);
  const lista = useMemo(() => ordenarProdutos(soDisponiveis ? produtos.filter((p) => p.situacao === 'DISPONIVEL') : produtos, ordem), [produtos, ordem, soDisponiveis]);
  const esgotados = produtos.filter((p) => p.situacao === 'ESGOTADO').length;

  return (
    <section className="lista" aria-labelledby="lista-titulo">
      <nav className="migalhas" aria-label="Você está em">
        <a href="#/">Início</a>
        <IconeSeta tamanho={14} />
        <span aria-current="page">{migalha}</span>
      </nav>
      <header className="lista__cabeca">
        <h1 id="lista-titulo">{titulo}</h1>
        <p>
          {produtos.length} {produtos.length === 1 ? 'produto' : 'produtos'}
        </p>
      </header>
      {atalhos}
      <div className="ferramentas">
        <label className="ferramentas__ordem">
          <span>Ordenar por</span>
          <select value={ordem} onChange={(e) => setOrdem(e.target.value as Ordem)}>
            {(Object.keys(ROTULO_ORDEM) as Ordem[]).map((o) => (
              <option key={o} value={o}>
                {ROTULO_ORDEM[o]}
              </option>
            ))}
          </select>
        </label>
        {esgotados > 0 && (
          <label className="ferramentas__chave">
            <input type="checkbox" checked={soDisponiveis} onChange={(e) => setSoDisponiveis(e.target.checked)} />
            <span>Esconder esgotados ({esgotados})</span>
          </label>
        )}
      </div>
      <ul className="grade">
        {lista.map((p, i) => (
          <CartaoProduto key={p.id} produto={p} prioridade={i < 8} />
        ))}
      </ul>
    </section>
  );
}
