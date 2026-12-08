/**
 * Custo/margem por produto (IF-24) e resultado do período (IF-25) na tela de relatórios.
 * PROVISÓRIO (Q-032): custo = média ponderada das compras lançadas com custo (regra em @frutas/dominio/margem.ts).
 */
import { Link } from 'react-router';
import type { LinhaMargem, PeriodoRelatorio } from '@frutas/dominio';
import { Carregando, Icone } from '../../componentes/index.ts';
import { comQuery } from '../../api/cliente.ts';
import { formatarDinheiro, formatarQuantidade } from '../../formatos.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { percentual, textoPeriodo } from './logica.ts';
import { BotaoCsv, ErroBloco } from './pecas.tsx';
import type { RelatorioMargemResposta, RelatorioResultado } from './tipos.ts';
import css from './Relatorios.module.css';

/** Margem com uma casa: 0.4368 → "43,7%"; negativa com sinal. */
function margemTexto(m: number | null): string {
  if (m === null) return '—';
  return `${(Math.round(m * 1000) / 10).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

function Dinheiro({ v, destacarNegativo }: { v: number; destacarNegativo?: boolean }) {
  return <span className={`numero ${destacarNegativo && v < 0 ? 'texto-divida' : ''}`}>{formatarDinheiro(v)}</span>;
}

// ---------------------------------------------------------------- margem por produto

export function Margem({ periodo }: { periodo: PeriodoRelatorio }) {
  const consulta = useConsulta<RelatorioMargemResposta>(comQuery('/api/relatorios/margem', { ...periodo }));
  const d = consulta.dados;
  return (
    <section className={`painel ${css.principal}`}>
      <div className={`painel__cabecalho ${css.cabecalhoProdutos}`}>
        <h2 className="painel__titulo">Custo e margem por produto</h2>
        <div className={css.filtros}>
          <BotaoCsv caminho={comQuery('/api/relatorios/margem.csv', { ...periodo })} nome={`margem-por-produto-${periodo.de}-a-${periodo.ate}.csv`} />
        </div>
      </div>
      {consulta.erro ? (
        <div className="painel__corpo">
          <ErroBloco mensagem={consulta.erro} aoTentar={consulta.recarregar} />
        </div>
      ) : !d ? (
        <Carregando />
      ) : d.produtos.length === 0 ? (
        <p className="tabela__vazio">Nenhum produto vendido neste período.</p>
      ) : (
        <TabelaMargem dados={d} />
      )}
      <p className={css.nota}>
        <Icone nome="alerta" tamanho={16} />
        Custo = média das compras lançadas com custo até {textoPeriodo({ de: periodo.ate, ate: periodo.ate })} (provisório). Produtos sem custo não
        entram no total. O atacado não aparece: é lançado só pelo valor.
      </p>
    </section>
  );
}

function TabelaMargem({ dados }: { dados: RelatorioMargemResposta }) {
  const t = dados.totais;
  return (
    <div className={css.rolagemProdutos}>
      <table className={css.tabelaProdutos}>
        <thead>
          <tr>
            <th scope="col">Produto</th>
            <th scope="col" className={`a-direita ${css.opcional}`}>
              Vendido
            </th>
            <th scope="col" className="a-direita">
              Receita
            </th>
            <th scope="col" className={`a-direita ${css.opcional}`}>
              Custo médio
            </th>
            <th scope="col" className={`a-direita ${css.opcional}`}>
              Custo estimado
            </th>
            <th scope="col" className="a-direita">
              Lucro bruto
            </th>
            <th scope="col" className="a-direita">
              Margem
            </th>
          </tr>
        </thead>
        <tbody>
          {dados.produtos.map((p: LinhaMargem) => (
            <tr key={`${p.produtoId}|${p.unidade}`}>
              <th scope="row">
                <span className={css.produto}>
                  <span className={css.codigo}>{p.codigo ?? ''}</span>
                  <span>{p.nome}</span>
                </span>
              </th>
              <td className={`a-direita numero ${css.opcional}`}>{formatarQuantidade(p.quantidadeMilesimos, p.unidade)}</td>
              <td className="a-direita numero">{formatarDinheiro(p.receitaCentavos)}</td>
              {p.semCusto ? (
                <>
                  <td className={`a-direita ${css.opcional}`}>
                    <span className="selo selo--alerta">Sem custo</span>
                  </td>
                  <td className={`a-direita texto-suave ${css.opcional}`}>—</td>
                  <td className="a-direita texto-suave">—</td>
                  <td className="a-direita texto-suave">—</td>
                </>
              ) : (
                <>
                  <td className={`a-direita numero ${css.opcional}`}>{formatarDinheiro(p.custoMedioUnitarioCentavos ?? 0)}</td>
                  <td className={`a-direita numero ${css.opcional}`}>{formatarDinheiro(p.custoEstimadoCentavos ?? 0)}</td>
                  <td className="a-direita">
                    <strong>
                      <Dinheiro v={p.lucroBrutoCentavos ?? 0} destacarNegativo />
                    </strong>
                  </td>
                  <td className={`a-direita numero ${(p.margem ?? 0) < 0 ? 'texto-divida' : ''}`}>{margemTexto(p.margem)}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">
              Total com custo
              {t.produtosSemCusto > 0 && (
                <span className={css.devedorDetalhe}>
                  {' '}
                  · {t.produtosSemCusto} sem custo ({formatarDinheiro(t.receitaSemCustoCentavos)} fora da margem)
                </span>
              )}
            </th>
            <td className={css.opcional} />
            <td className="a-direita numero">{formatarDinheiro(t.receitaComCustoCentavos)}</td>
            <td className={css.opcional} />
            <td className={`a-direita numero ${css.opcional}`}>{formatarDinheiro(t.custoEstimadoCentavos)}</td>
            <td className="a-direita">
              <Dinheiro v={t.lucroBrutoCentavos} destacarNegativo />
            </td>
            <td className="a-direita numero">{margemTexto(t.margem)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- resultado do período

export function Resultado({ periodo }: { periodo: PeriodoRelatorio }) {
  const { pode } = useSessao();
  const consulta = useConsulta<RelatorioResultado>(comQuery('/api/relatorios/resultado', { ...periodo }));
  const d = consulta.dados;
  return (
    <section className="painel">
      <div className={`painel__cabecalho ${css.cabecalhoProdutos}`}>
        <h2 className="painel__titulo">Resultado do período</h2>
        <div className={css.filtros}>
          <Link to={comQuery('/despesas', { ...periodo })} className="painel__link">
            {pode('despesa.lancar') ? 'Lançar despesas' : 'Ver despesas'}
          </Link>
          <BotaoCsv caminho={comQuery('/api/relatorios/resultado.csv', { ...periodo })} nome={`resultado-${periodo.de}-a-${periodo.ate}.csv`} />
        </div>
      </div>
      <div className="painel__corpo">
        {consulta.erro ? (
          <ErroBloco mensagem={consulta.erro} aoTentar={consulta.recarregar} />
        ) : !d ? (
          <Carregando />
        ) : (
          <div className={css.gradeResultado}>
            <ContaResultado dados={d} />
            <div>
              <h3 className={css.subtitulo}>Despesas por categoria</h3>
              {d.detalhes.despesasPorCategoria.length === 0 ? (
                <p className="texto-suave">Nenhuma despesa lançada no período.</p>
              ) : (
                <ul className={css.ranking}>
                  {d.detalhes.despesasPorCategoria.map((c) => (
                    <li key={c.categoria} className={css.linhaBarra}>
                      <span className={css.linhaBarraNome}>{c.categoria}</span>
                      <span className={`${css.linhaBarraValor} numero`}>{formatarDinheiro(c.valorCentavos)}</span>
                      <span className={css.trilho} aria-hidden="true">
                        <span
                          style={{
                            inlineSize: `${Math.max(2, (c.valorCentavos / Math.max(1, d.resultado.despesasCentavos)) * 100)}%`,
                          }}
                        />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <ul className={css.observacoes}>
                {d.detalhes.atacadoSemCustoCentavos > 0 && (
                  <li>
                    Atacado ({formatarDinheiro(d.detalhes.atacadoSemCustoCentavos)}) entra nas vendas sem custo: é lançado só pelo valor. O resultado real
                    é menor.
                  </li>
                )}
                {d.detalhes.produtosSemCusto > 0 && (
                  <li>
                    {d.detalhes.produtosSemCusto} {d.detalhes.produtosSemCusto === 1 ? 'produto vendido sem custo' : 'produtos vendidos sem custo'} (
                    {formatarDinheiro(d.detalhes.receitaSemCustoCentavos)}): lance o custo nas compras.
                  </li>
                )}
                <li>Compras lançadas no período: {formatarDinheiro(d.detalhes.comprasNoPeriodoCentavos)} (só para conferir; não entra na conta).</li>
              </ul>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function ContaResultado({ dados }: { dados: RelatorioResultado }) {
  const r = dados.resultado;
  const linhas: { rotulo: string; valor: number; total?: boolean; menos?: boolean }[] = [
    { rotulo: 'Vendas', valor: r.vendasBrutasCentavos },
    { rotulo: 'Devoluções e cancelamentos', valor: r.devolucoesCentavos, menos: true },
    { rotulo: 'Vendas líquidas', valor: r.vendasLiquidasCentavos, total: true },
    { rotulo: 'Custo das mercadorias', valor: r.custoMercadoriasCentavos, menos: true },
    { rotulo: 'Lucro bruto', valor: r.lucroBrutoCentavos, total: true },
    { rotulo: 'Despesas', valor: r.despesasCentavos, menos: true },
  ];
  return (
    <div>
      <dl className={css.conta}>
        {linhas.map((l) => (
          <div key={l.rotulo} className={`${css.linhaConta} ${l.total ? css.linhaContaTotal : ''}`}>
            <dt>{l.menos ? `(−) ${l.rotulo}` : l.rotulo}</dt>
            <dd className="numero">{l.menos && l.valor > 0 ? `− ${formatarDinheiro(l.valor)}` : <Dinheiro v={l.valor} destacarNegativo />}</dd>
          </div>
        ))}
        <div className={`${css.linhaConta} ${css.linhaContaResultado}`}>
          <dt>Resultado</dt>
          <dd>
            <Dinheiro v={r.resultadoCentavos} destacarNegativo />
          </dd>
        </div>
      </dl>
      <p className={css.notaPequena}>
        {r.margemResultado === null
          ? 'Sem vendas no período.'
          : r.margemResultado >= 0
            ? `Sobram ${percentual(r.margemResultado)} das vendas líquidas.`
            : `Prejuízo de ${percentual(-r.margemResultado)} das vendas líquidas.`}{' '}
        Período: {textoPeriodo(dados.periodo)}.
      </p>
    </div>
  );
}
