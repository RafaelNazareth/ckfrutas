import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import type { SaldoCliente } from '../../api/tipos.ts';
import { Aviso, Botao, BotaoLink, CabecalhoPagina, Campo, Carregando, Icone, Tabela } from '../../componentes/index.ts';
import { formatarData, formatarDinheiro } from '../../formatos.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { normalizar } from './logica.ts';
import { Iniciais, TagTipo } from './SeletorCliente.tsx';
import css from './fiado.module.css';

/** Rota /fiado — "quem deve": saldo de todos os clientes, do maior para o menor. */
export function PaginaQuemDeve() {
  const { pode } = useSessao();
  const navegar = useNavigate();
  const { dados, erro, carregando, recarregar } = useConsulta<SaldoCliente[]>('/api/fiado/saldos');
  const [busca, setBusca] = useState('');

  const devedores = useMemo(() => (dados ?? []).filter((s) => s.saldoCentavos > 0), [dados]);
  const comCredito = useMemo(() => (dados ?? []).filter((s) => s.saldoCentavos < 0), [dados]);
  const total = devedores.reduce((a, s) => a + s.saldoCentavos, 0);
  const totalAtacado = devedores.filter((s) => s.tipo === 'ATACADO').reduce((a, s) => a + s.saldoCentavos, 0);

  const filtrados = useMemo(() => {
    const b = normalizar(busca);
    return [...devedores, ...comCredito]
      .filter((s) => !b || normalizar(s.nome).includes(b))
      .sort((x, y) => y.saldoCentavos - x.saldoCentavos);
  }, [devedores, comCredito, busca]);

  const ehAtacado = devedores.filter((s) => s.tipo === 'ATACADO').length;
  const totalCredito = comCredito.reduce((a, s) => a - s.saldoCentavos, 0);

  return (
    <>
      <CabecalhoPagina
        titulo="Quem deve"
        subtitulo="Saldo do fiado de cada cliente, do maior para o menor."
        acoes={
          (pode('atacado.lancar_entrega') || pode('fiado.receber_pagamento')) && (
            <>
              {pode('fiado.receber_pagamento') && (
                <BotaoLink para="/fiado/pagamento" icone="dinheiro" variante="secundario">
                  Receber pagamento
                </BotaoLink>
              )}
              {pode('atacado.lancar_entrega') && (
                <BotaoLink para="/fiado/entrega" icone="caminhao">
                  Lançar entrega
                </BotaoLink>
              )}
            </>
          )
        }
      />

      {erro ? (
        <Aviso tipo="erro" acao={<Botao variante="secundario" onClick={recarregar}>Tentar de novo</Botao>}>
          {erro}
        </Aviso>
      ) : carregando && !dados ? (
        <Carregando texto="Somando o fiado…" />
      ) : (
        <div className={css.pagina}>
          <section className={css.indicadores} aria-label="Resumo do fiado">
            <div className={`${css.indicador} ${total > 0 ? css.tomDivida : css.tomOk}`}>
              <span className={css.indicadorRotulo}>
                <Icone nome="caderno" /> Total a receber
              </span>
              <span className={css.indicadorValor}>{formatarDinheiro(total)}</span>
              <span className={css.indicadorDetalhe}>{devedores.length === 0 ? 'Ninguém deve nada.' : 'Soma de quem está devendo'}</span>
            </div>
            <div className={css.indicador}>
              <span className={css.indicadorRotulo}>
                <Icone nome="pessoas" /> Clientes devendo
              </span>
              <span className={css.indicadorValor}>{devedores.length}</span>
              <span className={css.indicadorDetalhe}>
                {ehAtacado} de atacado · {devedores.length - ehAtacado} de varejo
              </span>
            </div>
            <div className={css.indicador}>
              <span className={css.indicadorRotulo}>
                <Icone nome="caminhao" /> Atacado
              </span>
              <span className={css.indicadorValor}>{formatarDinheiro(totalAtacado)}</span>
              <span className={css.indicadorDetalhe}>Fiado semanal (extrato na segunda)</span>
            </div>
            <div className={css.indicador}>
              <span className={css.indicadorRotulo}>
                <Icone nome="dinheiro" /> Crédito de clientes
              </span>
              <span className={css.indicadorValor}>{formatarDinheiro(totalCredito)}</span>
              <span className={css.indicadorDetalhe}>
                {comCredito.length === 0 ? 'Ninguém com crédito' : `${comCredito.length} ${comCredito.length === 1 ? 'cliente pagou' : 'clientes pagaram'} a mais`}
              </span>
            </div>
          </section>

          <section className={`painel ${css.painelLista}`}>
            <div className="painel__cabecalho">
              <h2 className="painel__titulo">Clientes com saldo</h2>
              <span className={css.contagem}>
                {filtrados.length} {filtrados.length === 1 ? 'cliente' : 'clientes'}
              </span>
            </div>
            {(dados?.length ?? 0) > 5 && (
              <div className={css.filtros}>
                <Campo rotulo="Buscar" type="search" placeholder="Nome do cliente" value={busca} onChange={(e) => setBusca(e.target.value)} />
              </div>
            )}
            <Tabela
              linhas={filtrados}
              chave={(s) => s.clienteId}
              aoClicarLinha={(s) => navegar(`/clientes/${s.clienteId}`)}
              vazio={busca ? `Ninguém com “${busca}” no fiado.` : 'Ninguém deve nada. Lance uma entrega para começar.'}
              colunas={[
                {
                  titulo: 'Cliente',
                  celula: (s) => (
                    <span className={css.nomeCliente}>
                      <Iniciais nome={s.nome} />
                      {s.nome}
                    </span>
                  ),
                },
                { titulo: 'Tipo', celula: (s) => <TagTipo tipo={s.tipo} /> },
                {
                  titulo: 'Último lançamento',
                  celula: (s) => <span className="texto-suave numero">{formatarData(s.ultimoLancamentoEm)}</span>,
                  esconderNoCelular: true,
                },
                {
                  titulo: 'Saldo',
                  alinhar: 'direita',
                  celula: (s) =>
                    s.saldoCentavos > 0 ? (
                      <strong className="texto-divida numero">{formatarDinheiro(s.saldoCentavos)}</strong>
                    ) : (
                      <span className="texto-ok numero">Crédito {formatarDinheiro(-s.saldoCentavos)}</span>
                    ),
                },
              ]}
            />
          </section>
        </div>
      )}
    </>
  );
}
