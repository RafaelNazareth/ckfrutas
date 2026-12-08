import { useMemo, useState } from 'react';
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
  Tabela,
  type Coluna,
} from '../../componentes/index.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { formatarQuantidade } from '../../formatos.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { aplicarFiltro, contarAbaixoDoMinimo, filtrarProdutos, situacaoSaldo, type FiltroEstoque } from './logica.ts';
import { ModalHistorico } from './ModalHistorico.tsx';
import { ModalPerdaAjuste } from './ModalPerdaAjuste.tsx';
import { SelosSituacao } from './SelosSituacao.tsx';
import css from './Estoque.module.css';

const FILTROS: readonly { valor: FiltroEstoque; rotulo: string }[] = [
  { valor: 'TODOS', rotulo: 'Todos' },
  { valor: 'ATENCAO', rotulo: 'Zerados ou negativos' },
  { valor: 'ESGOTADOS', rotulo: 'Marcados esgotado' },
  { valor: 'MINIMO', rotulo: 'Abaixo do mínimo' },
];

/** Rota /estoque — quanto tem de cada produto; clicar abre o histórico. */
export function PaginaEstoque() {
  const { pode } = useSessao();
  const { dados, erro, carregando, recarregar } = useConsulta<Produto[]>('/api/produtos');
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<FiltroEstoque>('TODOS');
  const [historicoId, setHistoricoId] = useState<string | null>(null);
  const [perda, setPerda] = useState<{ aberto: boolean; produto: Produto | null }>({ aberto: false, produto: null });

  const produtos = useMemo(() => dados ?? [], [dados]);
  const linhas = useMemo(() => filtrarProdutos(aplicarFiltro(produtos, filtro), busca), [produtos, filtro, busca]);
  const atencao = useMemo(() => produtos.filter((p) => p.saldoMilesimos <= 0).length, [produtos]);
  const negativos = useMemo(() => produtos.filter((p) => p.saldoMilesimos < 0).length, [produtos]);
  const esgotados = useMemo(() => produtos.filter((p) => p.esgotadoManual).length, [produtos]);
  const abaixoMinimo = useMemo(() => contarAbaixoDoMinimo(produtos), [produtos]);
  // Pega o produto da lista atual (saldo/esgotado atualizados depois de recarregar).
  const historico = historicoId ? (produtos.find((p) => p.id === historicoId) ?? null) : null;

  const colunas: Coluna<Produto>[] = [
    {
      titulo: 'Produto',
      celula: (p) => (
        <span className={css.produtoCelula}>
          <FotoProduto nome={p.nome} fotoUrl={p.fotoUrl} />
          <span>
            <span className={css.codigo}>{p.codigoCurto}</span>
            <span className={css.nomeProduto}>{p.nome}</span>
          </span>
        </span>
      ),
    },
    { titulo: 'Categoria', celula: (p) => p.categoriaNome ?? '—', esconderNoCelular: true },
    {
      titulo: 'Saldo',
      alinhar: 'direita',
      celula: (p) => {
        const s = situacaoSaldo(p.saldoMilesimos);
        return (
          <span className={s === 'NEGATIVO' ? css.saldoNegativo : s === 'ZERADO' ? css.saldoZerado : undefined}>
            {formatarQuantidade(p.saldoMilesimos, p.unidade)}
          </span>
        );
      },
    },
    {
      titulo: 'Situação',
      celula: (p) => (
        <span className={css.selos}>
          <SelosSituacao saldoMilesimos={p.saldoMilesimos} esgotadoManual={p.esgotadoManual} />
          {p.abaixoDoMinimo && (
            <span className="selo selo--alerta" title={`Mínimo: ${formatarQuantidade(p.estoqueMinimoMilesimos ?? 0, p.unidade)}`}>
              Repor
            </span>
          )}
        </span>
      ),
    },
  ];

  return (
    <>
      <CabecalhoPagina
        titulo="Estoque"
        subtitulo="Quanto tem de cada produto. Toque num produto para ver o histórico."
        acoes={
          <>
            {pode('estoque.compra') && (
              <BotaoLink para="/estoque/compra" icone="carrinho">
                Lançar compra
              </BotaoLink>
            )}
            {pode('estoque.perda_ajuste') && (
              <Botao variante="secundario" onClick={() => setPerda({ aberto: true, produto: null })}>
                Perda / ajuste
              </Botao>
            )}
          </>
        }
      />

      {erro && (
        <Aviso
          tipo="erro"
          acao={
            <Botao variante="discreto" onClick={recarregar}>
              Tentar de novo
            </Botao>
          }
        >
          {erro}
        </Aviso>
      )}

      {dados && (
        <section className={css.indicadores} aria-label="Resumo do estoque">
          <div className={css.indicador}>
            <span className={css.indicadorRotulo}>
              <Icone nome="caixa" tamanho={18} /> Produtos ativos
            </span>
            <span className={css.indicadorValor}>{produtos.length}</span>
            <span className={css.indicadorDetalhe}>{produtos.length - atencao} com saldo</span>
          </div>
          <div className={`${css.indicador}${atencao > 0 ? ` ${css.tomDivida}` : ''}`}>
            <span className={css.indicadorRotulo}>
              <Icone nome="alerta" tamanho={18} /> Zerados ou negativos
            </span>
            <span className={css.indicadorValor}>{atencao}</span>
            <span className={css.indicadorDetalhe}>
              {atencao === 0 ? 'Tudo com saldo' : `${negativos} ${negativos === 1 ? 'negativo' : 'negativos'}`}
            </span>
          </div>
          <div className={`${css.indicador}${esgotados > 0 ? ` ${css.tomAlerta}` : ''}`}>
            <span className={css.indicadorRotulo}>
              <Icone nome="etiqueta" tamanho={18} /> Marcados esgotado
            </span>
            <span className={css.indicadorValor}>{esgotados}</span>
            <span className={css.indicadorDetalhe}>Marcados à mão</span>
          </div>
          <button
            type="button"
            className={`${css.indicador}${abaixoMinimo > 0 ? ` ${css.tomAlerta}` : ''}`}
            onClick={() => setFiltro('MINIMO')}
            title="Mostrar só os que estão no mínimo ou abaixo"
          >
            <span className={css.indicadorRotulo}>
              <Icone nome="carrinho" tamanho={18} /> Abaixo do mínimo
            </span>
            <span className={css.indicadorValor}>{abaixoMinimo}</span>
            <span className={css.indicadorDetalhe}>{abaixoMinimo === 0 ? 'Nada para repor' : 'Para repor'}</span>
          </button>
        </section>
      )}

      <div className={`painel ${css.quadro}`}>
        <div className={css.barra}>
          <Campo
            rotulo="Buscar produto"
            type="search"
            placeholder="Nome ou código"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            prefixo={<Icone nome="busca" tamanho={20} />}
            autoComplete="off"
          />
          <div className={css.filtros} role="group" aria-label="Filtrar">
            {FILTROS.map((f) => (
              <button
                key={f.valor}
                type="button"
                className={css.filtro}
                aria-pressed={filtro === f.valor}
                onClick={() => setFiltro(f.valor)}
              >
                {f.rotulo}
              </button>
            ))}
          </div>
        </div>

        {carregando && !dados && <Carregando texto="Buscando estoque…" />}
        {dados && (
          <Tabela
            colunas={colunas}
            linhas={linhas}
            chave={(p) => p.id}
            aoClicarLinha={(p) => setHistoricoId(p.id)}
            vazio={
              produtos.length === 0
                ? 'Nenhum produto cadastrado ainda. Cadastre em Produtos.'
                : busca
                  ? `Nenhum produto com “${busca}”.`
                  : 'Nenhum produto neste filtro.'
            }
          />
        )}
      </div>

      <ModalHistorico
        key={historico?.id ?? 'nenhum'}
        produto={historico}
        aoFechar={() => setHistoricoId(null)}
        aoAlterar={recarregar}
        aoLancarPerda={(p) => {
          setHistoricoId(null);
          setPerda({ aberto: true, produto: p });
        }}
      />
      <ModalPerdaAjuste
        aberto={perda.aberto}
        produtoInicial={perda.produto}
        produtos={produtos}
        aoFechar={() => setPerda({ aberto: false, produto: null })}
        aoSalvar={() => {
          const id = perda.produto?.id ?? null;
          setPerda({ aberto: false, produto: null });
          recarregar();
          if (id) setHistoricoId(id); // volta ao histórico para ver a perda lançada
        }}
      />
    </>
  );
}
