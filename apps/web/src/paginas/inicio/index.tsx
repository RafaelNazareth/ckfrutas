import { Link } from 'react-router';
import type { ReactNode } from 'react';
import { Aviso, Botao, BotaoLink, Carregando, FotoProduto, Icone, Tabela, type NomeIcone } from '../../componentes/index.ts';
import { comQuery } from '../../api/cliente.ts';
import type { Produto, SaldoCliente } from '../../api/tipos.ts';
import { formatarData, formatarDinheiro, formatarQuantidade, hojeNaLoja, iniciais, saudacao } from '../../formatos.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { variacao } from '@frutas/dominio';
import type { RespostaVendasDia } from '../caixa/fechamento.ts';
import type { RelatorioVendas } from '../relatorios/tipos.ts';
import { Variacao } from '../relatorios/pecas.tsx';
import { contarParaRepor, fatiasPorCanal, fatiasPorForma, produtosEmAlerta, resumoFiado, ticketMedio, ultimos30Dias } from './painel.ts';
import css from './Painel.module.css';

/** Rota / — painel do dia: caixa, fiado a receber, quem mais deve e estoque em alerta. */
export function PaginaInicio() {
  const { usuario, pode } = useSessao();
  const verVendas = pode('consulta.vendas');
  const verFiado = pode('consulta.fiado');
  const verCatalogo = pode('consulta.catalogo');

  const vendas = useConsulta<RespostaVendasDia>(verVendas ? comQuery('/api/vendas', { data: hojeNaLoja() }) : null);
  const saldos = useConsulta<SaldoCliente[]>(verFiado ? '/api/fiado/saldos' : null);
  const produtos = useConsulta<Produto[]>(verCatalogo ? '/api/produtos' : null);
  const verRelatorios = pode('consulta.relatorios');
  const periodo30 = ultimos30Dias(hojeNaLoja());
  const mes = useConsulta<RelatorioVendas>(verRelatorios ? comQuery('/api/relatorios/vendas', { ...periodo30 }) : null);

  const nome = usuario?.nome.split(' ')[0] ?? '';
  const primeiroNome = nome.charAt(0).toUpperCase() + nome.slice(1);

  const totais = vendas.dados?.totais;
  const fiado = resumoFiado(saldos.dados, 6);
  const alertas = produtosEmAlerta(produtos.dados);
  const paraRepor = contarParaRepor(produtos.dados);
  const fatias = totais ? fatiasPorForma(totais.porForma) : [];

  return (
    <div className={css.painel}>
      <header className={css.topo}>
        <div>
          <h1 className={css.saudacao}>
            {saudacao()}, {primeiroNome}
          </h1>
          <p className="texto-suave">Como está a loja hoje.</p>
        </div>
        <div className="botoes">
          {pode('fiado.receber_pagamento') && (
            <BotaoLink para="/fiado/pagamento" variante="secundario" icone="dinheiro">
              Receber pagamento
            </BotaoLink>
          )}
          {pode('atacado.lancar_entrega') && (
            <BotaoLink para="/fiado/entrega" icone="caminhao">
              Lançar entrega
            </BotaoLink>
          )}
        </div>
      </header>

      <section className={css.indicadores} aria-label="Números de hoje">
        {verVendas && (
          <Indicador
            para="/vendas"
            icone="dinheiro"
            rotulo="Vendido hoje no caixa"
            valor={totais && !vendas.erro ? formatarDinheiro(totais.totalCentavos) : '—'}
            detalhe={
              vendas.erro
                ? 'Não carregou'
                : totais
                  ? `${totais.quantidadeVendas} ${totais.quantidadeVendas === 1 ? 'venda' : 'vendas'}`
                  : 'Carregando…'
            }
          />
        )}
        {verVendas && (
          <Indicador
            para="/vendas"
            icone="grafico"
            rotulo="Ticket médio"
            valor={totais && !vendas.erro ? formatarDinheiro(ticketMedio(totais.totalCentavos, totais.quantidadeVendas)) : '—'}
            detalhe={
              vendas.erro
                ? 'Não carregou'
                : totais && totais.canceladas.quantidade > 0
                  ? `${totais.canceladas.quantidade} ${totais.canceladas.quantidade === 1 ? 'cancelada' : 'canceladas'}`
                  : 'Por venda no balcão'
            }
          />
        )}
        {verFiado && (
          <Indicador
            para="/fiado"
            icone="caderno"
            tom={fiado.totalCentavos > 0 && !saldos.erro ? 'divida' : undefined}
            rotulo="Fiado a receber"
            valor={saldos.dados && !saldos.erro ? formatarDinheiro(fiado.totalCentavos) : '—'}
            detalhe={
              saldos.erro
                ? 'Não carregou'
                : saldos.dados
                  ? `${fiado.quantidadeDevedores} ${fiado.quantidadeDevedores === 1 ? 'cliente devendo' : 'clientes devendo'}`
                  : 'Carregando…'
            }
          />
        )}
        {verCatalogo && (
          <Indicador
            para="/estoque"
            icone="caixa"
            tom={alertas.length > 0 && !produtos.erro ? 'alerta' : undefined}
            rotulo="Estoque em alerta"
            valor={produtos.dados && !produtos.erro ? String(alertas.length) : '—'}
            detalhe={
              produtos.erro
                ? 'Não carregou'
                : !produtos.dados
                  ? 'Carregando…'
                  : paraRepor > 0
                    ? `${paraRepor} no estoque mínimo ou abaixo`
                    : alertas.length === 1
                      ? 'produto zerado ou esgotado'
                      : 'produtos zerados ou esgotados'
            }
          />
        )}
      </section>

      {verRelatorios && (
        <section className="painel">
          <div className="painel__cabecalho">
            <h2 className="painel__titulo">Últimos 30 dias</h2>
            <Link to={comQuery('/relatorios', { ...periodo30 })} className="painel__link">
              Ver relatórios
            </Link>
          </div>
          <div className="painel__corpo">
            {mes.erro ? (
              <ErroPainel mensagem={mes.erro} aoTentar={mes.recarregar} />
            ) : !mes.dados ? (
              <Carregando />
            ) : (
              <Ultimos30Dias dados={mes.dados} />
            )}
          </div>
        </section>
      )}

      <div className={css.grade}>
        {verFiado && (
          <section className={`painel ${css.principal}`}>
            <div className="painel__cabecalho">
              <h2 className="painel__titulo">Quem mais deve</h2>
              <Link to="/fiado" className="painel__link">
                Ver todos
              </Link>
            </div>
            {saldos.erro ? (
              <ErroPainel mensagem={saldos.erro} aoTentar={saldos.recarregar} />
            ) : saldos.carregando || !saldos.dados ? (
              <Carregando />
            ) : (
              <Tabela<SaldoCliente>
                linhas={fiado.maiores}
                chave={(s) => s.clienteId}
                aoClicarLinha={undefined}
                vazio="Ninguém deve nada no momento."
                colunas={[
                  {
                    titulo: 'Cliente',
                    celula: (s) => (
                      <Link to={`/clientes/${s.clienteId}`} className={css.cliente}>
                        <span className={css.avatar} aria-hidden="true">
                          {iniciais(s.nome)}
                        </span>
                        <span>{s.nome}</span>
                      </Link>
                    ),
                  },
                  {
                    titulo: 'Tipo',
                    celula: (s) => <span className={`selo ${s.tipo === 'ATACADO' ? 'selo--uva' : ''}`}>{s.tipo === 'ATACADO' ? 'Atacado' : 'Varejo'}</span>,
                    esconderNoCelular: true,
                  },
                  { titulo: 'Último lançamento', celula: (s) => formatarData(s.ultimoLancamentoEm), esconderNoCelular: true },
                  { titulo: 'Saldo', celula: (s) => <span className="texto-divida numero">{formatarDinheiro(s.saldoCentavos)}</span>, alinhar: 'direita' },
                ]}
              />
            )}
          </section>
        )}

        <div className={css.lateral}>
          {verVendas && (
            <section className="painel">
              <div className="painel__cabecalho">
                <h2 className="painel__titulo">Recebido hoje</h2>
                <Link to="/vendas" className="painel__link">
                  Detalhes
                </Link>
              </div>
              <div className="painel__corpo">
                {vendas.erro ? (
                  <ErroPainel mensagem={vendas.erro} aoTentar={vendas.recarregar} />
                ) : !totais ? (
                  <Carregando />
                ) : fatias.length === 0 ? (
                  <p className="texto-suave">Nada recebido no caixa hoje ainda.</p>
                ) : (
                  <ul className={css.formas}>
                    {fatias.map((f) => (
                      <li key={f.forma} className={css.forma}>
                        <span className={css.formaRotulo}>{f.rotulo}</span>
                        <span className={`${css.formaValor} numero`}>{formatarDinheiro(f.valorCentavos)}</span>
                        <span className={css.barra} aria-hidden="true">
                          <span className={css.barraCheia} style={{ inlineSize: `${Math.max(2, f.fracao * 100)}%` }} />
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          )}

          {verCatalogo && (
            <section className="painel">
              <div className="painel__cabecalho">
                <h2 className="painel__titulo">Estoque em alerta</h2>
                {pode('estoque.compra') ? (
                  <Link to="/estoque/compra" className="painel__link">
                    Lançar compra
                  </Link>
                ) : (
                  <Link to="/estoque" className="painel__link">
                    Ver estoque
                  </Link>
                )}
              </div>
              {produtos.erro ? (
                <div className={css.erroPainel}>
                  <ErroPainel mensagem={produtos.erro} aoTentar={produtos.recarregar} />
                </div>
              ) : !produtos.dados ? (
                <Carregando />
              ) : alertas.length === 0 ? (
                <p className={`painel__corpo texto-suave`}>Tudo com saldo e acima do mínimo. Nada esgotado.</p>
              ) : (
                <ul className={css.alertas}>
                  {alertas.slice(0, 6).map((p) => (
                    <li key={p.id}>
                      <Link to={`/produtos/${p.id}`} className={css.alerta}>
                        <span className={css.alertaProduto}>
                          <FotoProduto nome={p.nome} fotoUrl={p.fotoUrl} />
                          <span>{p.nome}</span>
                        </span>
                        {p.esgotadoManual ? (
                          <span className="selo selo--alerta">Esgotado</span>
                        ) : p.saldoMilesimos > 0 && p.abaixoDoMinimo ? (
                          <span className="selo selo--alerta numero" title="No estoque mínimo ou abaixo">
                            Repor · {formatarQuantidade(p.saldoMilesimos, p.unidade)}
                          </span>
                        ) : (
                          <span className={`selo ${p.saldoMilesimos < 0 ? 'selo--perigo' : 'selo--alerta'} numero`}>
                            {formatarQuantidade(p.saldoMilesimos, p.unidade)}
                          </span>
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/** Vendido, ticket médio (com comparação), balcão × atacado × site e à vista × fiado dos últimos 30 dias. */
function Ultimos30Dias({ dados }: { dados: RelatorioVendas }) {
  const { geral } = dados.resumo;
  const antes = dados.anterior.resumo.geral;
  const titulo = 'Comparado com os 30 dias anteriores';
  const { aVistaCentavos, fiadoCentavos } = dados.aVistaFiado;
  const totalPagamento = aVistaCentavos + fiadoCentavos;
  const barras = (linhas: { rotulo: string; valorCentavos: number; fracao: number }[]) => (
    <ul className={css.formas}>
      {linhas.map((f) => (
        <li key={f.rotulo} className={css.forma}>
          <span className={css.formaRotulo}>{f.rotulo}</span>
          <span className={`${css.formaValor} numero`}>{formatarDinheiro(f.valorCentavos)}</span>
          <span className={css.barra} aria-hidden="true">
            <span className={css.barraCheia} style={{ inlineSize: `${f.valorCentavos > 0 ? Math.max(2, f.fracao * 100) : 0}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
  return (
    <div className={css.trintaDias}>
      <div className={css.trintaNumeros}>
        <div>
          <span className={css.indicadorRotulo}>
            Vendido <Variacao valor={variacao(geral.totalCentavos, antes.totalCentavos)} titulo={titulo} />
          </span>
          <span className={`${css.indicadorValor} numero`}>{formatarDinheiro(geral.totalCentavos)}</span>
          <span className={css.indicadorDetalhe}>
            {geral.quantidade} {geral.quantidade === 1 ? 'venda' : 'vendas'} · antes {formatarDinheiro(antes.totalCentavos)}
          </span>
        </div>
        <div>
          <span className={css.indicadorRotulo}>
            Ticket médio <Variacao valor={variacao(geral.ticketMedioCentavos, antes.ticketMedioCentavos)} titulo={titulo} />
          </span>
          <span className={`${css.indicadorValorMenor} numero`}>{formatarDinheiro(geral.ticketMedioCentavos)}</span>
          <span className={css.indicadorDetalhe}>antes {formatarDinheiro(antes.ticketMedioCentavos)}</span>
        </div>
      </div>
      <div>
        <h3 className={css.subtitulo}>Balcão × atacado × site</h3>
        {barras(fatiasPorCanal(dados.resumo))}
      </div>
      <div>
        <h3 className={css.subtitulo}>À vista × fiado</h3>
        {barras([
          { rotulo: 'À vista', valorCentavos: aVistaCentavos, fracao: totalPagamento ? aVistaCentavos / totalPagamento : 0 },
          { rotulo: 'Fiado', valorCentavos: fiadoCentavos, fracao: totalPagamento ? fiadoCentavos / totalPagamento : 0 },
        ])}
      </div>
    </div>
  );
}

/** Aviso de erro dentro de um painel, com "Tentar de novo" (ex.: API fora do ar). */
function ErroPainel({ mensagem, aoTentar }: { mensagem: string; aoTentar: () => void }) {
  return (
    <Aviso
      tipo="erro"
      acao={
        <Botao variante="secundario" onClick={aoTentar}>
          Tentar de novo
        </Botao>
      }
    >
      {mensagem}
    </Aviso>
  );
}

function Indicador({
  para,
  icone,
  rotulo,
  valor,
  detalhe,
  tom,
}: {
  para: string;
  icone: NomeIcone;
  rotulo: string;
  valor: string;
  detalhe: ReactNode;
  tom?: 'divida' | 'alerta';
}) {
  return (
    <Link to={para} className={`${css.indicador} ${tom ? css[tom === 'divida' ? 'tomDivida' : 'tomAlerta'] : ''}`}>
      <span className={css.indicadorRotulo}>
        <Icone nome={icone} tamanho={18} />
        {rotulo}
      </span>
      <span className={`${css.indicadorValor} numero`}>{valor}</span>
      <span className={css.indicadorDetalhe}>{detalhe}</span>
    </Link>
  );
}
