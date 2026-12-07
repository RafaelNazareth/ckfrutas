import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { UNIDADES } from '@frutas/dominio';
import type { Produto } from '../../api/tipos.ts';
import {
  Aviso,
  Botao,
  BotaoLink,
  CabecalhoPagina,
  Campo,
  Carregando,
  FotoProduto,
  Icone,
  Selecao,
  Tabela,
  type Coluna,
} from '../../componentes/index.ts';
import { formatarDinheiro, formatarQuantidade } from '../../formatos.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { Selos, useMarcarEsgotado, type Categoria } from './comum.tsx';
import { filtrarProdutos } from './logica.ts';
import { ImportarProdutos } from './ImportarProdutos.tsx';
import e from './Produtos.module.css';

/** Rota /produtos — lista de produtos e preços. Com `?importar=planilha`, a importação por planilha (doc 23). */
export function PaginaProdutos() {
  const [params] = useSearchParams();
  return params.get('importar') ? <ImportarProdutos /> : <ListaDeProdutos />;
}

function ListaDeProdutos() {
  const { pode } = useSessao();
  const navegar = useNavigate();
  // Busca tudo uma vez e filtra na tela: catálogo pequeno, e assim a busca acha também pelo código curto.
  const produtos = useConsulta<Produto[]>('/api/produtos?incluirInativos=true');
  const categorias = useConsulta<Categoria[]>('/api/categorias');
  const [busca, setBusca] = useState('');
  const [categoriaId, setCategoriaId] = useState('');
  const [incluirInativos, setIncluirInativos] = useState(false);
  const [trocados, setTrocados] = useState<Record<string, Produto>>({});
  const { alternar, mudando } = useMarcarEsgotado();
  const podeEsgotar = pode('produto.marcar_esgotado');

  const lista = useMemo(() => (produtos.dados ?? []).map((p) => trocados[p.id] ?? p), [produtos.dados, trocados]);
  const visiveis = useMemo(
    () => filtrarProdutos(lista, { busca, categoriaId, incluirInativos }),
    [lista, busca, categoriaId, incluirInativos],
  );
  const filtrando = busca.trim() !== '' || categoriaId !== '';
  // Selo do site só na exceção: se a maioria dos ativos está no site, marca quem está fora (e vice-versa).
  const site = useMemo(() => {
    const ativos = lista.filter((p) => p.ativo);
    if (ativos.length === 0) return null;
    const noSite = ativos.filter((p) => p.vendidoOnline).length;
    return noSite * 2 >= ativos.length ? ('FORA_DO_SITE' as const) : ('NO_SITE' as const);
  }, [lista]);

  const colunas: Coluna<Produto>[] = [
    {
      titulo: 'Código',
      celula: (p) => <span className={e.codigo}>{p.codigoCurto}</span>,
    },
    {
      titulo: 'Produto',
      celula: (p) => (
        <span className={`${e.produtoCelula}${p.ativo ? '' : ` ${e.linhaInativa}`}`}>
          <FotoProduto nome={p.nome} fotoUrl={p.fotoUrl} />
          <span className={e.produtoTexto}>
            <span className={e.nome}>{p.nome}</span>
            <Selos produto={p} site={site} />
            {p.categoriaNome && <span className={e.categoria}>{p.categoriaNome}</span>}
          </span>
        </span>
      ),
    },
    {
      titulo: 'Unidade',
      celula: (p) => UNIDADES[p.unidade]?.rotulo ?? p.unidade,
      esconderNoCelular: true,
    },
    {
      titulo: 'Varejo',
      celula: (p) => <span className={e.semQuebra}>{formatarDinheiro(p.precoCentavos)}</span>,
      alinhar: 'direita',
    },
    {
      titulo: 'Atacado',
      celula: (p) => <span className={e.semQuebra}>{formatarDinheiro(p.precoAtacadoCentavos)}</span>,
      alinhar: 'direita',
    },
    {
      titulo: 'Estoque',
      celula: (p) => (
        <span className={`${e.semQuebra}${p.saldoMilesimos < 0 ? ' texto-divida' : ''}`}>
          {formatarQuantidade(p.saldoMilesimos, p.unidade)}
        </span>
      ),
      alinhar: 'direita',
    },
  ];
  if (podeEsgotar) {
    colunas.push({
      titulo: 'Disponibilidade',
      alinhar: 'direita',
      celula: (p) =>
        p.ativo ? (
          <Botao
            variante="secundario"
            className={`${e.acaoRapida} ${p.esgotadoManual ? e.acaoVoltar : e.acaoEsgotar}`}
            carregando={mudando === p.id}
            disabled={mudando !== null && mudando !== p.id}
            // A linha inteira abre o produto: o clique (e o Enter) no botão não pode subir para ela.
            onClick={async (ev) => {
              ev.stopPropagation();
              const novo = await alternar(p);
              if (novo) setTrocados((t) => ({ ...t, [novo.id]: novo }));
            }}
            onKeyDown={(ev) => ev.stopPropagation()}
            aria-label={`${p.esgotadoManual ? 'Marcar disponível' : 'Marcar esgotado'}: ${p.nome}`}
          >
            {/* Texto curto em tela média (tabela apertada), longo no PC largo e no celular. */}
            <span className={e.textoLongo}>{p.esgotadoManual ? 'Marcar disponível' : 'Marcar esgotado'}</span>
            <span className={e.textoCurto} aria-hidden="true">
              {p.esgotadoManual ? 'Disponível' : 'Esgotar'}
            </span>
          </Botao>
        ) : (
          <span className="texto-suave">—</span>
        ),
    });
  }

  const opcoesCategoria = [
    ...(categorias.dados ?? []).map((c) => ({ valor: c.id, rotulo: c.nome })),
    { valor: 'sem', rotulo: 'Sem categoria' },
  ];

  return (
    <section>
      <CabecalhoPagina
        titulo="Produtos"
        subtitulo="Preços, códigos do livrinho e estoque"
        acoes={
          <>
            <BotaoLink para="/livrinho" variante="secundario" icone="caderno">
              Livrinho
            </BotaoLink>
            {pode('produto.editar') && (
              <BotaoLink para="/produtos?importar=planilha" variante="secundario" icone="lista">
                Importar planilha
              </BotaoLink>
            )}
            {pode('produto.editar') && (
              <BotaoLink para="/produtos/novo" icone="mais">
                Novo produto
              </BotaoLink>
            )}
          </>
        }
      />

      {produtos.erro && (
        <Aviso
          tipo="erro"
          acao={
            <Botao variante="secundario" onClick={produtos.recarregar}>
              Tentar de novo
            </Botao>
          }
        >
          {produtos.erro}
        </Aviso>
      )}

      <div className={`painel ${e.quadro}`}>
        <div className={e.filtros} role="search">
          <Campo
            rotulo="Buscar"
            type="search"
            placeholder="Nome ou código"
            value={busca}
            onChange={(ev) => setBusca(ev.target.value)}
            prefixo={<Icone nome="busca" tamanho={20} />}
            autoComplete="off"
          />
          <Selecao
            rotulo="Categoria"
            vazio="Todas"
            opcoes={opcoesCategoria}
            value={categoriaId}
            onChange={(ev) => setCategoriaId(ev.target.value)}
          />
          <label className={e.marcar}>
            <input type="checkbox" checked={incluirInativos} onChange={(ev) => setIncluirInativos(ev.target.checked)} />
            Mostrar inativos
          </label>
        </div>

        {produtos.carregando && !produtos.dados && <Carregando texto="Carregando produtos…" />}
        {produtos.dados && (
          <>
            <Tabela
              colunas={colunas}
              linhas={visiveis}
              chave={(p) => p.id}
              aoClicarLinha={(p) => navegar(`/produtos/${p.id}`)}
              vazio={
                produtos.dados.length === 0
                  ? pode('produto.editar')
                    ? 'Nenhum produto ainda. Use "Novo produto" para cadastrar o primeiro.'
                    : 'Nenhum produto cadastrado ainda.'
                  : filtrando
                    ? 'Nada encontrado. Confira a busca ou a categoria.'
                    : 'Nenhum produto ativo. Marque "Mostrar inativos" para ver os desativados.'
              }
            />
            {visiveis.length > 0 && (
              <p className={e.contagem}>
                Mostrando {visiveis.length} de {lista.length} {lista.length === 1 ? 'produto' : 'produtos'}
                {site === 'FORA_DO_SITE' && ' · selo “Fora do site” = não aparece na loja virtual (os sem selo aparecem)'}
                {site === 'NO_SITE' && ' · selo “No site” = aparece na loja virtual (os sem selo não aparecem)'}
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}
