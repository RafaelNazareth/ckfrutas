import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  CANAIS_RELATORIO,
  ehCanalRelatorio,
  ehUnidade,
  MAXIMO_DIAS_RELATORIO,
  ROTULO_CANAL,
  UNIDADES,
  variacao,
  type CanalRelatorio,
  type OrdemProdutos,
  type ProdutoRelatorio,
} from '@frutas/dominio';
import { Botao, CabecalhoPagina, Carregando, Icone } from '../../componentes/index.ts';
import { comQuery } from '../../api/cliente.ts';
import { formatarData, formatarDinheiro, formatarQuantidade, hojeNaLoja, iniciais } from '../../formatos.ts';
import { useConsulta, type Consulta } from '../../ganchos/useConsulta.ts';
import { ROTULO_FORMA } from '../caixa/carrinho.ts';
import { CLASSE_CANAL, GraficoDias } from './GraficoDias.tsx';
import { Margem, Resultado } from './Financeiro.tsx';
import { BotaoCsv, ErroBloco, Variacao } from './pecas.tsx';
import { ATALHOS, atalhoDoPeriodo, percentual, periodoDoAtalho, textoPeriodo, type Atalho } from './logica.ts';
import type { RelatorioFiado, RelatorioProdutos, RelatorioVendas } from './tipos.ts';
import { IconeExtra } from './IconeExtra.tsx';
import css from './Relatorios.module.css';

const ORDENS: { id: OrdemProdutos; rotulo: string }[] = [
  { id: 'valor', rotulo: 'Maior valor' },
  { id: 'quantidade', rotulo: 'Maior quantidade' },
  { id: 'nome', rotulo: 'Nome (A–Z)' },
];

const DATA = /^\d{4}-\d{2}-\d{2}$/;

/** Rota /relatorios — vendas do período por canal, por dia, por produto, formas de pagamento e fiado. */
export function PaginaRelatorios() {
  const hoje = hojeNaLoja();
  const [busca, setBusca] = useSearchParams();
  const padrao = periodoDoAtalho('mes', hoje);
  const de = DATA.test(busca.get('de') ?? '') ? busca.get('de')! : padrao.de;
  const ate = DATA.test(busca.get('ate') ?? '') ? busca.get('ate')! : padrao.ate;
  const canalBruto = busca.get('canal') ?? '';
  const canal: CanalRelatorio | null = ehCanalRelatorio(canalBruto) ? canalBruto : null;
  const ordemBruta = busca.get('ordem');
  const ordem: OrdemProdutos = ordemBruta === 'quantidade' || ordemBruta === 'nome' ? ordemBruta : 'valor';
  const periodo = { de, ate };
  const atalho = atalhoDoPeriodo(periodo, hoje);
  const [personalizando, setPersonalizando] = useState(false);

  const vendas = useConsulta<RelatorioVendas>(comQuery('/api/relatorios/vendas', periodo));
  const produtos = useConsulta<RelatorioProdutos>(comQuery('/api/relatorios/produtos', { ...periodo, canal: canal ?? undefined, ordem }));
  const fiado = useConsulta<RelatorioFiado>(comQuery('/api/relatorios/fiado', { limite: 6 }));

  function mudar(params: Record<string, string | null>) {
    const nova = new URLSearchParams(busca);
    for (const [k, v] of Object.entries(params)) {
      if (v === null) nova.delete(k);
      else nova.set(k, v);
    }
    setBusca(nova, { replace: true });
  }

  function escolherAtalho(a: Atalho) {
    setPersonalizando(false);
    mudar({ ...periodoDoAtalho(a, hoje) });
  }

  const semVendas = vendas.dados !== undefined && vendas.dados.resumo.geral.quantidade === 0;
  const textoDoPeriodo = textoPeriodo(periodo);

  return (
    <div className={css.pagina}>
      <CabecalhoPagina
        titulo="Relatórios"
        subtitulo={<>Vendas de {textoDoPeriodo} · balcão, atacado e site</>}
        acoes={
          <Botao variante="secundario" onClick={() => window.print()}>
            <IconeExtra nome="imprimir" />
            Imprimir
          </Botao>
        }
      />

      <section className={css.barraPeriodo} aria-label="Período">
        <div className={css.atalhos} role="group" aria-label="Atalhos de período">
          {ATALHOS.map((a) => (
            <button
              key={a.id}
              type="button"
              className={css.atalho}
              aria-pressed={!personalizando && atalho === a.id}
              onClick={() => escolherAtalho(a.id)}
            >
              {a.rotulo}
            </button>
          ))}
          <button
            type="button"
            className={css.atalho}
            aria-pressed={personalizando || atalho === 'personalizado'}
            onClick={() => setPersonalizando(true)}
          >
            <Icone nome="calendario" tamanho={16} />
            Personalizado
          </button>
        </div>
        {(personalizando || atalho === 'personalizado') && (
          <FormPeriodo
            key={`${de}|${ate}`}
            de={de}
            ate={ate}
            hoje={hoje}
            aoAplicar={(p) => {
              setPersonalizando(false);
              mudar(p);
            }}
          />
        )}
      </section>

      {vendas.erro ? (
        <ErroBloco mensagem={vendas.erro} aoTentar={vendas.recarregar} />
      ) : !vendas.dados ? (
        <div className={css.carregandoGrande}>
          <Carregando texto="Montando o relatório…" />
        </div>
      ) : (
        <>
          <Resumo dados={vendas.dados} />

          {semVendas ? (
            <div className={css.vazio}>
              <span className={css.vazioIcone} aria-hidden="true">
                <Icone nome="grafico" tamanho={28} />
              </span>
              <h2>Sem vendas no período</h2>
              <p className="texto-suave">
                Nenhuma venda no balcão, entrega no atacado ou pedido pago no site entre {textoDoPeriodo}. Escolha outro período acima.
              </p>
            </div>
          ) : (
            <section className="painel">
              <div className="painel__cabecalho">
                <h2 className="painel__titulo">
                  Vendas por {vendas.dados.periodo.dias <= 62 ? 'dia' : vendas.dados.periodo.dias <= 186 ? 'semana' : 'mês'}
                </h2>
                <BotaoCsv caminho={comQuery('/api/relatorios/dias.csv', periodo)} nome={`vendas-por-dia-${de}-a-${ate}.csv`} />
              </div>
              <div className="painel__corpo">
                <GraficoDias serie={vendas.dados.porDia} />
              </div>
            </section>
          )}
        </>
      )}

      <div className={semVendas ? css.resumosUnico : css.resumos}>
        {!semVendas && (
          <MaisVendidos dados={produtos.dados} erro={produtos.erro} />
        )}
        {vendas.dados && !semVendas && <FormasPagamento dados={vendas.dados} />}
        <QuemDeve consulta={fiado} />
      </div>
      {!semVendas && (
        <section className={`painel ${css.principal}`}>
          <div className={`painel__cabecalho ${css.cabecalhoProdutos}`}>
            <h2 className="painel__titulo">Por produto</h2>
            <div className={css.filtros}>
              <div className={css.atalhos} role="group" aria-label="Canal">
                {[null, ...CANAIS_RELATORIO].map((c) => (
                  <button
                    key={c ?? 'todos'}
                    type="button"
                    className={`${css.atalho} ${css.atalhoPequeno}`}
                    aria-pressed={canal === c}
                    onClick={() => mudar({ canal: c })}
                  >
                    {c ? ROTULO_CANAL[c] : 'Todos'}
                  </button>
                ))}
              </div>
              <label className={css.ordem}>
                <span className={css.soLeitor}>Ordenar por</span>
                <select value={ordem} onChange={(e) => mudar({ ordem: e.target.value === 'valor' ? null : e.target.value })}>
                  {ORDENS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.rotulo}
                    </option>
                  ))}
                </select>
              </label>
              <BotaoCsv
                caminho={comQuery('/api/relatorios/produtos.csv', { ...periodo, canal: canal ?? undefined, ordem })}
                nome={`vendas-por-produto-${de}-a-${ate}.csv`}
              />
            </div>
          </div>
          {produtos.erro ? (
            <div className="painel__corpo">
              <ErroBloco mensagem={produtos.erro} aoTentar={produtos.recarregar} />
            </div>
          ) : !produtos.dados ? (
            <Carregando />
          ) : (
            <TabelaProdutos produtos={produtos.dados.produtos} canal={canal} />
          )}
          {canal !== 'SITE' && canal !== 'BALCAO' && (
            <p className={css.nota}>
              <Icone nome="alerta" tamanho={16} />
              O atacado não aparece por produto: as entregas são lançadas no fiado só pelo valor.
            </p>
          )}
        </section>
      )}

      {!semVendas && <Margem periodo={periodo} />}
      <Resultado periodo={periodo} />
    </div>
  );
}

// ---------------------------------------------------------------- período personalizado

function FormPeriodo({ de, ate, hoje, aoAplicar }: { de: string; ate: string; hoje: string; aoAplicar: (p: { de: string; ate: string }) => void }) {
  const [inicio, setInicio] = useState(de);
  const [fim, setFim] = useState(ate);
  const [erro, setErro] = useState<string | null>(null);

  function aplicar(e: FormEvent) {
    e.preventDefault();
    if (!DATA.test(inicio) || !DATA.test(fim)) return setErro('Informe as duas datas.');
    if (inicio > fim) return setErro('A data inicial deve vir antes da final.');
    const dias = (Date.parse(fim) - Date.parse(inicio)) / 86_400_000 + 1;
    if (dias > MAXIMO_DIAS_RELATORIO) return setErro(`Escolha no máximo ${MAXIMO_DIAS_RELATORIO} dias.`);
    setErro(null);
    aoAplicar({ de: inicio, ate: fim });
  }

  return (
    <form className={css.formPeriodo} onSubmit={aplicar} noValidate>
      <label className={css.campoData}>
        <span>De</span>
        <input type="date" value={inicio} max={hoje} onChange={(e) => setInicio(e.target.value)} />
      </label>
      <label className={css.campoData}>
        <span>Até</span>
        <input type="date" value={fim} max={hoje} onChange={(e) => setFim(e.target.value)} />
      </label>
      <Botao type="submit">Ver período</Botao>
      {erro && (
        <p className={css.erroPeriodo} role="alert">
          {erro}
        </p>
      )}
    </form>
  );
}

// ---------------------------------------------------------------- resumo por canal

function Resumo({ dados }: { dados: RelatorioVendas }) {
  const { canais, geral } = dados.resumo;
  const ant = dados.anterior;
  const tituloComparacao = `Comparado com ${textoPeriodo(ant.periodo)}`;
  const { aVistaCentavos, fiadoCentavos, fracaoFiado } = dados.aVistaFiado;
  const contagem = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
  const nomeQtd: Record<CanalRelatorio, [string, string]> = {
    BALCAO: ['venda', 'vendas'],
    ATACADO: ['entrega', 'entregas'],
    SITE: ['pedido pago', 'pedidos pagos'],
  };
  return (
    <section className={css.indicadores} aria-label="Resumo do período">
      <div className={`${css.indicador} ${css.indicadorTotal}`}>
        <span className={css.indicadorRotulo}>
          <Icone nome="grafico" tamanho={18} />
          Total vendido
          <Variacao valor={variacao(geral.totalCentavos, ant.resumo.geral.totalCentavos)} titulo={tituloComparacao} />
        </span>
        <span className={`${css.indicadorValor} numero`}>{formatarDinheiro(geral.totalCentavos)}</span>
        <span className={css.indicadorDetalhe}>
          {contagem(geral.quantidade, 'venda', 'vendas')} · ticket médio {formatarDinheiro(geral.ticketMedioCentavos)}
        </span>
        <span className={css.indicadorDetalhe}>
          Antes ({textoPeriodo(ant.periodo)}): {formatarDinheiro(ant.resumo.geral.totalCentavos)} · ticket{' '}
          {formatarDinheiro(ant.resumo.geral.ticketMedioCentavos)}
        </span>
        {geral.totalCentavos > 0 && (
          <span className={css.indicadorDetalhe}>
            À vista {formatarDinheiro(aVistaCentavos)} · fiado {formatarDinheiro(fiadoCentavos)} ({percentual(fracaoFiado)})
          </span>
        )}
        {geral.totalCentavos > 0 && (
          <span className={css.composicao} aria-hidden="true">
            {CANAIS_RELATORIO.filter((c) => canais[c].totalCentavos > 0).map((c) => (
              <span key={c} className={CLASSE_CANAL[c]} style={{ flexGrow: canais[c].totalCentavos }} />
            ))}
          </span>
        )}
      </div>
      {CANAIS_RELATORIO.map((c) => {
        const r = canais[c];
        const [um, varios] = nomeQtd[c];
        return (
          <div key={c} className={css.indicador}>
            <span className={css.indicadorRotulo}>
              <span className={`${css.amostra} ${CLASSE_CANAL[c]}`} aria-hidden="true" />
              {ROTULO_CANAL[c]}
              {r.totalCentavos > 0 && <span className={css.participacao}>{percentual(r.participacao)}</span>}
            </span>
            <span className={`${css.indicadorValor} ${css.indicadorValorMenor} numero`}>{formatarDinheiro(r.totalCentavos)}</span>
            <span className={css.indicadorDetalhe}>
              {contagem(r.quantidade, um, varios)}
              {r.quantidade > 0 && <> · ticket {formatarDinheiro(r.ticketMedioCentavos)}</>}
            </span>
            <span className={css.indicadorDetalhe}>
              <Variacao valor={variacao(r.totalCentavos, ant.resumo.canais[c].totalCentavos)} titulo={tituloComparacao} /> vs. antes
            </span>
          </div>
        );
      })}
    </section>
  );
}

// ---------------------------------------------------------------- por produto

function TabelaProdutos({ produtos, canal }: { produtos: ProdutoRelatorio[]; canal: CanalRelatorio | null }) {
  if (produtos.length === 0) {
    return (
      <p className="tabela__vazio">
        {canal ? `Nenhum produto vendido no ${ROTULO_CANAL[canal].toLowerCase()} neste período.` : 'Nenhum produto vendido neste período.'}
      </p>
    );
  }
  const total = produtos.reduce((s, p) => s + p.valorCentavos, 0);
  const porCanal = canal === null;
  const soma = (c: CanalRelatorio) => produtos.reduce((s, p) => s + p.porCanal[c].valorCentavos, 0);
  return (
    <div className={css.rolagemProdutos}>
      <table className={css.tabelaProdutos}>
        <thead>
          <tr>
            <th scope="col">Produto</th>
            <th scope="col" className="a-direita">
              Quantidade
            </th>
            {porCanal && (
              <>
                <th scope="col" className={`a-direita ${css.opcional}`}>
                  Balcão
                </th>
                <th scope="col" className={`a-direita ${css.opcional}`}>
                  Site
                </th>
              </>
            )}
            <th scope="col" className="a-direita">
              Valor
            </th>
            <th scope="col" className={`a-direita ${css.opcional}`}>
              % do valor
            </th>
          </tr>
        </thead>
        <tbody>
          {produtos.map((p) => (
            <tr key={`${p.produtoId}|${p.unidade}`}>
              <th scope="row">
                <span className={css.produto}>
                  <span className={css.codigo}>{p.codigo ?? ''}</span>
                  <span>{p.nome}</span>
                </span>
              </th>
              <td className="a-direita numero">{formatarQuantidade(p.quantidadeMilesimos, p.unidade)}</td>
              {porCanal && (
                <>
                  <td className={`a-direita ${css.opcional}`}>
                    <ValorOuTraco v={p.porCanal.BALCAO.valorCentavos} />
                  </td>
                  <td className={`a-direita ${css.opcional}`}>
                    <ValorOuTraco v={p.porCanal.SITE.valorCentavos} />
                  </td>
                </>
              )}
              <td className="a-direita numero">
                <strong>{formatarDinheiro(p.valorCentavos)}</strong>
              </td>
              <td className={`a-direita numero texto-suave ${css.opcional}`}>{percentual(total > 0 ? p.valorCentavos / total : 0)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">
              Total · {produtos.length} {produtos.length === 1 ? 'produto' : 'produtos'}
            </th>
            <td />
            {porCanal && (
              <>
                <td className={`a-direita numero ${css.opcional}`}>{formatarDinheiro(soma('BALCAO'))}</td>
                <td className={`a-direita numero ${css.opcional}`}>{formatarDinheiro(soma('SITE'))}</td>
              </>
            )}
            <td className="a-direita numero">{formatarDinheiro(total)}</td>
            <td className={css.opcional} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function ValorOuTraco({ v }: { v: number }) {
  return v > 0 ? <span className="numero">{formatarDinheiro(v)}</span> : <span className="texto-suave">—</span>;
}

function plural(unidade: string): string {
  if (!ehUnidade(unidade)) return unidade;
  const r = UNIDADES[unidade].rotulo as string;
  return r.charAt(0).toUpperCase() + r.slice(1) + 's';
}

function MaisVendidos({ dados, erro }: { dados: RelatorioProdutos | undefined; erro: string | null }) {
  const [criterio, setCriterio] = useState<'valor' | 'quantidade'>('valor');
  const top = dados?.maisVendidos;
  const maxValor = top?.porValor[0]?.valorCentavos ?? 0;
  return (
    <section className="painel">
      <div className="painel__cabecalho">
        <h2 className="painel__titulo">Mais vendidos</h2>
        <div className={css.atalhos} role="group" aria-label="Critério">
          {(['valor', 'quantidade'] as const).map((c) => (
            <button key={c} type="button" className={`${css.atalho} ${css.atalhoPequeno}`} aria-pressed={criterio === c} onClick={() => setCriterio(c)}>
              {c === 'valor' ? 'Valor' : 'Quantidade'}
            </button>
          ))}
        </div>
      </div>
      <div className="painel__corpo">
        {erro ? (
          <p className="texto-suave">Não carregou.</p>
        ) : !top ? (
          <Carregando />
        ) : top.porValor.length === 0 ? (
          <p className="texto-suave">Nenhum produto vendido no período.</p>
        ) : criterio === 'valor' ? (
          <ol className={css.ranking}>
            {top.porValor.map((p) => (
              <Barrinha key={`${p.produtoId}|${p.unidade}`} nome={p.nome} valor={formatarDinheiro(p.valorCentavos)} fracao={maxValor ? p.valorCentavos / maxValor : 0} />
            ))}
          </ol>
        ) : (
          <div className={css.gruposUnidade}>
            {top.porQuantidade.map((g) => {
              const max = g.produtos[0]?.quantidadeMilesimos ?? 0;
              return (
                <div key={g.unidade}>
                  <h3 className={css.subtitulo}>{plural(g.unidade)}</h3>
                  <ol className={css.ranking}>
                    {g.produtos.map((p) => (
                      <Barrinha
                        key={p.produtoId}
                        nome={p.nome}
                        valor={formatarQuantidade(p.quantidadeMilesimos, p.unidade)}
                        fracao={max ? p.quantidadeMilesimos / max : 0}
                      />
                    ))}
                  </ol>
                </div>
              );
            })}
            <p className={css.notaPequena}>Quilos e unidades não se somam: um ranking por unidade.</p>
          </div>
        )}
      </div>
    </section>
  );
}

function Barrinha({ nome, valor, fracao }: { nome: string; valor: string; fracao: number }) {
  return (
    <li className={css.linhaBarra}>
      <span className={css.linhaBarraNome}>{nome}</span>
      <span className={`${css.linhaBarraValor} numero`}>{valor}</span>
      <span className={css.trilho} aria-hidden="true">
        <span style={{ inlineSize: `${Math.max(2, fracao * 100)}%` }} />
      </span>
    </li>
  );
}

// ---------------------------------------------------------------- formas de pagamento

const ROTULO_RECEBIMENTO: Record<string, string> = {
  ...ROTULO_FORMA,
  TRANSFERENCIA: 'Transferência',
  BOLETO: 'Boleto',
  CHEQUE: 'Cheque',
};

function rotuloRecebimento(forma: string | null): string {
  if (!forma) return 'Sem forma informada';
  return ROTULO_RECEBIMENTO[forma.toUpperCase()] ?? forma.charAt(0).toUpperCase() + forma.slice(1).toLowerCase();
}

function FormasPagamento({ dados }: { dados: RelatorioVendas }) {
  const { balcao, site } = dados.formasPagamento;
  const linhasBalcao = (['DINHEIRO', 'PIX', 'CARTAO_DEBITO', 'CARTAO_CREDITO', 'FIADO'] as const)
    .map((f) => ({ rotulo: f === 'FIADO' ? 'Fiado (anotado)' : ROTULO_FORMA[f], valor: balcao[f] }))
    .filter((l) => l.valor > 0);
  const linhasSite = [
    { rotulo: 'Pix', valor: site.PIX },
    { rotulo: 'Cartão', valor: site.CARTAO },
  ].filter((l) => l.valor > 0);
  const rec = dados.recebimentosFiado;
  return (
    <section className="painel">
      <div className="painel__cabecalho">
        <h2 className="painel__titulo">Formas de pagamento</h2>
      </div>
      <div className={`painel__corpo ${css.formas}`}>
        <GrupoFormas titulo="Balcão" linhas={linhasBalcao} vazio="Sem vendas no balcão." />
        <GrupoFormas titulo="Site" linhas={linhasSite} vazio="Sem pedidos pagos no site." />
        <GrupoFormas
          titulo="Recebido do fiado"
          linhas={rec.porForma.map((r) => ({ rotulo: rotuloRecebimento(r.forma), valor: r.valorCentavos }))}
          vazio="Nenhum pagamento de fiado no período."
          rodape={rec.quantidade > 0 ? `${rec.quantidade} ${rec.quantidade === 1 ? 'pagamento' : 'pagamentos'} · ${formatarDinheiro(rec.totalCentavos)}` : undefined}
        />
        {(dados.cancelados.balcao.quantidade > 0 || dados.cancelados.site.quantidade > 0 || dados.descontoBalcaoCentavos > 0) && (
          <ul className={css.observacoes}>
            {dados.cancelados.balcao.quantidade > 0 && (
              <li>
                {dados.cancelados.balcao.quantidade} {dados.cancelados.balcao.quantidade === 1 ? 'venda cancelada' : 'vendas canceladas'} no balcão (
                {formatarDinheiro(dados.cancelados.balcao.totalCentavos)}), fora dos totais.
              </li>
            )}
            {dados.cancelados.site.quantidade > 0 && (
              <li>
                {dados.cancelados.site.quantidade} {dados.cancelados.site.quantidade === 1 ? 'pedido pago e cancelado' : 'pedidos pagos e cancelados'} no site (
                {formatarDinheiro(dados.cancelados.site.totalCentavos)}), fora dos totais.
              </li>
            )}
            {dados.descontoBalcaoCentavos > 0 && <li>Descontos dados no balcão: {formatarDinheiro(dados.descontoBalcaoCentavos)}.</li>}
          </ul>
        )}
      </div>
    </section>
  );
}

function GrupoFormas({ titulo, linhas, vazio, rodape }: { titulo: string; linhas: { rotulo: string; valor: number }[]; vazio: string; rodape?: string }) {
  const total = linhas.reduce((s, l) => s + l.valor, 0);
  return (
    <div>
      <h3 className={css.subtitulo}>{titulo}</h3>
      {linhas.length === 0 ? (
        <p className="texto-suave">{vazio}</p>
      ) : (
        <ul className={css.ranking}>
          {linhas
            .sort((a, b) => b.valor - a.valor)
            .map((l) => (
              <Barrinha key={l.rotulo} nome={l.rotulo} valor={formatarDinheiro(l.valor)} fracao={total ? l.valor / total : 0} />
            ))}
        </ul>
      )}
      {rodape && <p className={css.notaPequena}>{rodape}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- fiado

function QuemDeve({ consulta }: { consulta: Consulta<RelatorioFiado> }) {
  const d = consulta.dados;
  return (
    <section className="painel">
      <div className="painel__cabecalho">
        <h2 className="painel__titulo">Fiado a receber hoje</h2>
        <Link to="/fiado" className="painel__link">
          Ver todos
        </Link>
      </div>
      {consulta.erro ? (
        <div className="painel__corpo">
          <ErroBloco mensagem={consulta.erro} aoTentar={consulta.recarregar} />
        </div>
      ) : !d ? (
        <Carregando />
      ) : (
        <>
          <div className={css.fiadoTotal}>
            <span className={`numero ${d.totalAReceberCentavos > 0 ? 'texto-divida' : ''}`}>{formatarDinheiro(d.totalAReceberCentavos)}</span>
            <span className="texto-suave">
              {d.clientesDevendo} {d.clientesDevendo === 1 ? 'cliente devendo' : 'clientes devendo'}
            </span>
          </div>
          {d.maiores.length === 0 ? (
            <p className="painel__corpo texto-suave">Ninguém deve nada no momento.</p>
          ) : (
            <ul className={css.devedores}>
              {d.maiores.map((m) => (
                <li key={m.clienteId}>
                  <Link to={`/clientes/${m.clienteId}`} className={css.devedor} title="Abrir o extrato do cliente">
                    <span className={css.avatar} aria-hidden="true">
                      {iniciais(m.nome)}
                    </span>
                    <span className={css.devedorNome}>
                      <span>{m.nome}</span>
                      <span className={css.devedorDetalhe}>
                        {m.tipo === 'ATACADO' ? 'Atacado' : 'Varejo'} · últ. lançamento {formatarData(m.ultimoLancamentoEm)}
                      </span>
                    </span>
                    <span className="texto-divida numero">{formatarDinheiro(m.saldoCentavos)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
