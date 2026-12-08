import { useEffect, useState, type FormEvent } from 'react';
import { api, comQuery, ErroApi, mensagemDeErro } from '../../api/cliente.ts';
import { Aviso, AreaTexto, Botao, CabecalhoPagina, Campo, Carregando, Icone, Modal, Tabela, useAvisos, type NomeIcone } from '../../componentes/index.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { formatarData, formatarDataHora, formatarDinheiro, formatarHora, hojeNaLoja } from '../../formatos.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { ROTULO_FORMA, rotuloConta } from './carrinho.ts';
import {
  linhasPorConta,
  linhasPorForma,
  plural,
  quantidadeComUnidade,
  textoQuantidadeVendas,
  totalPorConta,
  type LinhaFechamento, type RespostaVendasDia, type VendaDetalhe, type VendaDoDia } from './fechamento.ts';
import { obterArmazenamento } from './useCaixa.ts';
import { itensParaDevolver } from './devolucao.ts';
import { FormDevolucao } from './FormDevolucao.tsx';
import css from './Vendas.module.css';

export function TelaVendas() {
  const [data, setData] = useState(hojeNaLoja());
  const { dados, erro, carregando, recarregar } = useConsulta<RespostaVendasDia>(data ? comQuery('/api/vendas', { data }) : null);
  const [aberta, setAberta] = useState<string | null>(null);
  const [pendentesLocais, setPendentesLocais] = useState(0);

  // Vendas deste computador que ainda não chegaram ao servidor: o fechamento pode estar incompleto.
  useEffect(() => {
    let vivo = true;
    obterArmazenamento()
      .listarVendas('PENDENTE')
      .then((l) => vivo && setPendentesLocais(l.length))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [dados]);

  const t = dados?.totais;

  return (
    <div className={css.pagina}>
      {/* Na impressão o título é o "Fechamento do caixa" logo abaixo (sem repetir "Vendas do dia"). */}
      <div className={css.naoImprimir}>
      <CabecalhoPagina
        titulo="Vendas do dia"
        subtitulo={`Balcão · ${formatarData(data)}`}
        acoes={
          <div className={`${css.acoes} ${css.naoImprimir}`}>
            <Campo rotulo="Data" type="date" value={data} max={hojeNaLoja()} onChange={(e) => setData(e.target.value)} />
            <Botao variante="secundario" onClick={recarregar}>
              Atualizar
            </Botao>
            <Botao onClick={() => window.print()} disabled={!dados || carregando}>
              Imprimir fechamento
            </Botao>
          </div>
        }
      />
      </div>

      <header className={css.soImpressao}>
        <h1 className={css.tituloImpressao}>Fechamento do caixa — {formatarData(data)}</h1>
        <p>Balcão · impresso em {formatarDataHora(new Date())}</p>
      </header>

      {pendentesLocais > 0 && (
        <div className={css.naoImprimir}>
          <Aviso tipo="info">
            Este computador tem {pendentesLocais} {pendentesLocais === 1 ? 'venda' : 'vendas'} do caixa ainda não {pendentesLocais === 1 ? 'enviada' : 'enviadas'}. Os totais abaixo podem estar incompletos.
          </Aviso>
        </div>
      )}
      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      {carregando && !dados && <Carregando texto="Buscando vendas…" />}

      {t && dados && (
        <>
          <section className={css.indicadores} aria-label="Resumo do dia">
            <Indicador icone="grafico" rotulo="Total vendido" valor={formatarDinheiro(t.totalCentavos)}
              detalhe={
                t.devolucoes && t.devolucoes.quantidade > 0
                  ? `Sem as canceladas e com ${formatarDinheiro(t.devolucoes.totalCentavos)} devolvidos`
                  : 'Sem as canceladas'
              }
            />
            <Indicador
              icone="carrinho"
              rotulo="Vendas válidas"
              valor={String(t.quantidadeVendas)}
              detalhe={t.canceladas.quantidade > 0 ? `Sem contar ${plural(t.canceladas.quantidade, 'cancelada')}` : 'Concluídas no balcão'}
            />
            <Indicador
              icone="dinheiro"
              rotulo="Dinheiro na gaveta (vendas)"
              valor={formatarDinheiro(t.porForma.DINHEIRO)}
              detalhe={`Troco dado: ${formatarDinheiro(t.trocoCentavos)}`}
            />
            <Indicador
              icone="alerta"
              rotulo="Canceladas"
              valor={String(t.canceladas.quantidade)}
              detalhe={`${formatarDinheiro(t.canceladas.totalCentavos)} (fora do total)`}
              alerta={t.canceladas.quantidade > 0}
            />
          </section>

          <section className={css.colunas}>
            <QuadroTotais titulo="Por forma de pagamento" linhas={linhasPorForma(t)} total={t.totalCentavos} />
            <QuadroTotais titulo="Conferência das maquininhas" linhas={linhasPorConta(t)} vazio="Nenhum cartão ou Pix." />
            <QuadroTotais titulo="Total por conta / maquininha" linhas={totalPorConta(t)} vazio="Nenhuma conta informada." />
          </section>

          <section className={`painel ${css.painelVendas}`}>
            <div className="painel__cabecalho">
              <h2 className="painel__titulo">Vendas do balcão</h2>
              <span className="selo">{textoQuantidadeVendas(dados.vendas)}</span>
            </div>
          <Tabela<VendaDoDia>
            linhas={dados.vendas}
            chave={(v) => v.id}
            aoClicarLinha={(v) => setAberta(v.id)}
            vazio="Nenhuma venda neste dia."
            colunas={[
              { titulo: 'Hora', celula: (v) => formatarHora(v.criadaEm) },
              { titulo: 'Nº', celula: (v) => <span className="numero">{v.sequencia}</span>, esconderNoCelular: true },
              {
                titulo: 'Pagamento',
                celula: (v) => v.formas.map((f) => ROTULO_FORMA[f] ?? f).join(' + '),
              },
              { titulo: 'Cliente', celula: (v) => v.clienteNome ?? '—', esconderNoCelular: true },
              { titulo: 'Operador', celula: (v) => v.usuarioNome, esconderNoCelular: true },
              {
                titulo: 'Total',
                alinhar: 'direita',
                celula: (v) =>
                  v.status === 'CANCELADA' ? (
                    <span className={css.cancelada}>
                      <span className="selo selo--perigo">Cancelada</span> <s>{formatarDinheiro(v.totalCentavos)}</s>
                    </span>
                  ) : (v.devolvidoCentavos ?? 0) > 0 ? (
                    <span className={css.cancelada}>
                      <span className="selo selo--alerta">Devolvido {formatarDinheiro(v.devolvidoCentavos ?? 0)}</span>
                      <strong>{formatarDinheiro(v.totalCentavos)}</strong>
                    </span>
                  ) : (
                    <strong>{formatarDinheiro(v.totalCentavos)}</strong>
                  ),
              },
            ]}
          />
          </section>
        </>
      )}

      {aberta && (
        <DetalheVenda
          id={aberta}
          aoFechar={() => setAberta(null)}
          aoCancelar={() => {
            recarregar();
          }}
        />
      )}
    </div>
  );
}

function Indicador({ icone, rotulo, valor, detalhe, alerta }: { icone: NomeIcone; rotulo: string; valor: string; detalhe: string; alerta?: boolean }) {
  return (
    <div className={`${css.indicador} ${alerta ? css.tomAlerta : ''}`}>
      <span className={css.indicadorRotulo}>
        <Icone nome={icone} tamanho={18} />
        {rotulo}
      </span>
      <strong className={`${css.indicadorValor} numero`}>{valor}</strong>
      <span className={css.indicadorDetalhe}>{detalhe}</span>
    </div>
  );
}

function QuadroTotais({ titulo, linhas, total, vazio }: { titulo: string; linhas: LinhaFechamento[]; total?: number; vazio?: string }) {
  return (
    <div className={`painel ${css.quadro}`}>
      <div className="painel__cabecalho">
        <h2 className="painel__titulo">{titulo}</h2>
      </div>
      {linhas.length === 0 ? (
        <p className={`texto-suave ${css.quadroVazio}`}>{vazio}</p>
      ) : (
        <table className={css.tabelaTotais}>
          <tbody>
            {linhas.map((l) => (
              <tr key={l.chave}>
                <td>{l.rotulo}</td>
                <td className="a-direita numero">{formatarDinheiro(l.valorCentavos)}</td>
              </tr>
            ))}
          </tbody>
          {total !== undefined && (
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="a-direita numero">{formatarDinheiro(total)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      )}
    </div>
  );
}

function DetalheVenda({ id, aoFechar, aoCancelar }: { id: string; aoFechar: () => void; aoCancelar: () => void }) {
  const { pode } = useSessao();
  const avisos = useAvisos();
  const { dados: v, erro, carregando, recarregar } = useConsulta<VendaDetalhe>(`/api/vendas/${id}`);
  const [cancelando, setCancelando] = useState(false);
  const [devolvendo, setDevolvendo] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [erroMotivo, setErroMotivo] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function cancelar(e: FormEvent) {
    e.preventDefault();
    if (motivo.trim().length < 3) return setErroMotivo('Escreva o motivo (mínimo 3 letras)');
    setSalvando(true);
    try {
      await api('POST', `/api/vendas/${id}/cancelar`, { motivo: motivo.trim() });
      avisos.sucesso('Venda cancelada');
      setCancelando(false);
      recarregar();
      aoCancelar();
    } catch (x) {
      if (x instanceof ErroApi) setErroMotivo(x.porCampo().motivo ?? mensagemDeErro(x));
      else setErroMotivo(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal aberto titulo={v ? `Venda nº ${v.sequencia}` : 'Venda'} aoFechar={aoFechar}>
      {carregando && !v && <Carregando />}
      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      {v && (
        <div className={css.detalhe}>
          <p>
            {formatarDataHora(v.criadaEm)} · {v.usuarioNome}
            {v.dispositivoNome && ` · ${v.dispositivoNome}`}
            {v.clienteNome && (
              <>
                {' '}
                · cliente <strong>{v.clienteNome}</strong>
              </>
            )}
          </p>
          {v.status === 'CANCELADA' && (
            <Aviso tipo="erro">
              Cancelada em {formatarDataHora(v.canceladaEm)} por {v.canceladaPorNome ?? '—'}: {v.motivoCancelamento}
            </Aviso>
          )}
          <table className={`${css.tabelaTotais} ${css.tabelaItens}`}>
            <thead>
              <tr>
                <th>Produto</th>
                <th className="a-direita">Qtd.</th>
                <th className="a-direita">Preço</th>
                <th className="a-direita">Subtotal</th>
              </tr>
            </thead>
            <tbody>
              {v.itens.map((i, n) => (
                <tr key={n}>
                  <td>
                    {i.codigoCurto} {i.nome}
                    {i.precoCadastroCentavos !== null && i.precoCadastroCentavos !== i.precoUnitarioCentavos && (
                      <span className="texto-suave"> (cadastro: {formatarDinheiro(i.precoCadastroCentavos)})</span>
                    )}
                  </td>
                  <td className="a-direita numero">{quantidadeComUnidade(i.quantidadeMilesimos, i.unidade)}</td>
                  <td className="a-direita numero">{formatarDinheiro(i.precoUnitarioCentavos)}</td>
                  <td className="a-direita numero">{formatarDinheiro(i.subtotalCentavos)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              {v.descontoCentavos > 0 && (
                <tr>
                  <td colSpan={3}>Desconto</td>
                  <td className="a-direita numero">−{formatarDinheiro(v.descontoCentavos)}</td>
                </tr>
              )}
              <tr>
                <td colSpan={3}>Total</td>
                <td className="a-direita numero">{formatarDinheiro(v.totalCentavos)}</td>
              </tr>
            </tfoot>
          </table>

          <h3 className={css.subtitulo}>Pagamentos</h3>
          <ul className={css.pagamentos}>
            {v.pagamentos.map((p, n) => (
              <li key={n}>
                <span>
                  {ROTULO_FORMA[p.forma] ?? p.forma}
                  {p.contaRecebimento && ` · ${rotuloConta(p.contaRecebimento)}`}
                  {p.recebidoCentavos !== null && p.recebidoCentavos > p.valorCentavos && (
                    <span className="texto-suave">
                      {' '}
                      · recebeu {formatarDinheiro(p.recebidoCentavos)}, troco {formatarDinheiro(p.recebidoCentavos - p.valorCentavos)}
                    </span>
                  )}
                </span>
                <span className="numero">{formatarDinheiro(p.valorCentavos)}</span>
              </li>
            ))}
          </ul>
          {v.observacao && <p>Obs.: {v.observacao}</p>}

          {(v.devolucoes?.length ?? 0) > 0 && (
            <>
              <h3 className={css.subtitulo}>Devoluções</h3>
              <ul className={css.devolucoes}>
                {v.devolucoes!.map((d) => (
                  <li key={d.id}>
                    <span className={css.devolucaoLinha}>
                      <span>
                        {formatarDataHora(d.criadaEm)} · {d.usuarioNome}
                      </span>
                      <strong className="numero">−{formatarDinheiro(d.valorCentavos)}</strong>
                    </span>
                    <span>{d.itens.map((i) => `${quantidadeComUnidade(i.quantidadeMilesimos, i.unidade)} ${i.nome}`).join(', ')}</span>
                    <span className="texto-suave">
                      {d.pagamentos.map((p) => `${ROTULO_FORMA[p.forma] ?? p.forma} ${formatarDinheiro(p.valorCentavos)}`).join(' + ')} · {d.motivo}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {devolvendo && (
            <FormDevolucao
              venda={v}
              aoVoltar={() => setDevolvendo(false)}
              aoDevolver={() => {
                setDevolvendo(false);
                recarregar();
                aoCancelar();
              }}
            />
          )}

          {v.status === 'CONCLUIDA' && !cancelando && !devolvendo && (
            <div className="botoes">
              {pode('venda.devolver') && itensParaDevolver(v).length > 0 && (
                <Botao variante="secundario" onClick={() => setDevolvendo(true)}>
                  Devolver itens
                </Botao>
              )}
              {pode('venda.cancelar') && (v.devolvidoCentavos ?? 0) === 0 && (
                <Botao variante="perigo" onClick={() => setCancelando(true)}>
                  Cancelar venda
                </Botao>
              )}
            </div>
          )}
          {cancelando && (
            <form className="formulario" onSubmit={cancelar} noValidate>
              <AreaTexto
                rotulo="Motivo do cancelamento"
                value={motivo}
                onChange={(e) => {
                  setMotivo(e.target.value);
                  setErroMotivo(null);
                }}
                erro={erroMotivo}
                dica="O estoque volta e, se foi fiado, a dívida é estornada."
                autoFocus
              />
              <div className="botoes">
                <Botao variante="secundario" onClick={() => setCancelando(false)}>
                  Voltar
                </Botao>
                <Botao type="submit" variante="perigo" carregando={salvando}>
                  Confirmar cancelamento
                </Botao>
              </div>
            </form>
          )}
        </div>
      )}
    </Modal>
  );
}
