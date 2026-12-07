import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { saldoDevedor, type LancamentoFiado } from '@frutas/dominio';
import { api, mensagemDeErro } from '../../api/cliente.ts';
import type { Cliente, Lancamento } from '../../api/tipos.ts';
import { Aviso, Botao, BotaoLink, CabecalhoPagina, Carregando, Icone, Modal, useAvisos } from '../../componentes/index.ts';
import { formatarData, formatarDinheiro } from '../../formatos.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { descreverSaldo, NOME_TIPO } from '../fiado/logica.ts';
import { TagTipo } from '../fiado/SeletorCliente.tsx';
import css from '../fiado/fiado.module.css';
import { ExtratoSemanal } from './Extrato.tsx';
import { FormCliente } from './FormCliente.tsx';
import { Historico } from './Historico.tsx';
import { ModalSaldoInicial } from './ModalSaldoInicial.tsx';

type Aba = 'extrato' | 'historico' | 'dados';
const ABAS: readonly { id: Aba; rotulo: string }[] = [
  { id: 'extrato', rotulo: 'Extrato da semana' },
  { id: 'historico', rotulo: 'Histórico' },
  { id: 'dados', rotulo: 'Dados' },
];

/** Rota /clientes/:id — ficha: saldo, extrato semanal (?semana=AAAA-MM-DD), histórico e dados (?aba=). */
export function PaginaCliente() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const { pode } = useSessao();
  const cli = useConsulta<Cliente>(`/api/clientes/${id}`);
  const lanc = useConsulta<Lancamento[]>(`/api/clientes/${id}/lancamentos`);
  const [saldoInicialAberto, setSaldoInicialAberto] = useState(false);

  const abaParam = params.get('aba');
  const aba: Aba = abaParam === 'historico' || abaParam === 'dados' ? abaParam : 'extrato';
  const semana = params.get('semana');

  function mudarParams(mudar: Record<string, string | null>) {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(mudar)) {
      if (v === null) p.delete(k);
      else p.set(k, v);
    }
    setParams(p, { replace: true });
  }

  const [versaoExtrato, setVersaoExtrato] = useState(0);
  function recarregarTudo() {
    lanc.recarregar();
    cli.recarregar();
    setVersaoExtrato((v) => v + 1);
  }

  if (cli.erro)
    return (
      <>
        <CabecalhoPagina titulo="Cliente" voltarPara="/clientes" />
        <Aviso tipo="erro" acao={<Botao variante="secundario" onClick={cli.recarregar}>Tentar de novo</Botao>}>
          {cli.erro}
        </Aviso>
      </>
    );
  const cliente = cli.dados?.id === id ? cli.dados : undefined;
  if (!cliente) return <Carregando texto="Abrindo cliente…" />;

  const saldo = lanc.dados ? saldoDevedor(lanc.dados as readonly LancamentoFiado[]) : null;
  const contato = [cliente.responsavel, cliente.telefone].filter(Boolean).join(' · ');
  const ultimo = lanc.dados && lanc.dados.length > 0 ? lanc.dados[lanc.dados.length - 1] : undefined;

  return (
    <>
      <CabecalhoPagina
        titulo={cliente.nome}
        voltarPara="/clientes"
        subtitulo={
          <>
            <TagTipo tipo={cliente.tipo} inativo={!cliente.ativo} /> {contato}
          </>
        }
        acoes={
          ((cliente.ativo && (pode('atacado.lancar_entrega') || pode('fiado.receber_pagamento'))) || pode('fiado.saldo_inicial')) && (
            <>
              {pode('fiado.saldo_inicial') && (
                <Botao variante="discreto" onClick={() => setSaldoInicialAberto(true)}>
                  Saldo inicial (caderno)
                </Botao>
              )}
              {cliente.ativo && pode('fiado.receber_pagamento') && (
                <BotaoLink para={`/fiado/pagamento?cliente=${cliente.id}`} icone="dinheiro" variante="secundario">
                  Receber pagamento
                </BotaoLink>
              )}
              {cliente.ativo && pode('atacado.lancar_entrega') && (
                <BotaoLink para={`/fiado/entrega?cliente=${cliente.id}`} icone="caminhao">
                  Lançar entrega
                </BotaoLink>
              )}
            </>
          )
        }
      />

      <div className={css.pagina}>
        {!cliente.ativo && (
          <div className={css.naoImprimir}>
            <Aviso tipo="info">Cliente inativo: não aparece na busca de entregas e pagamentos. O histórico continua guardado.</Aviso>
          </div>
        )}

        <section className={`${css.indicadores} ${css.naoImprimir}`} aria-label="Resumo do cliente">
          <div className={`${css.indicador} ${saldo !== null && saldo > 0 ? css.tomDivida : saldo !== null ? css.tomOk : ''}`}>
            <span className={css.indicadorRotulo}>
              <Icone nome="caderno" /> Saldo atual
            </span>
            {lanc.erro ? (
              <span className="texto-divida">{lanc.erro}</span>
            ) : saldo === null ? (
              <Carregando texto="Somando…" />
            ) : (
              <>
                <span className={css.indicadorValor}>{formatarDinheiro(Math.abs(saldo))}</span>
                <span className={css.indicadorDetalhe}>{descreverSaldo(saldo)}</span>
              </>
            )}
          </div>
          <div className={css.indicador}>
            <span className={css.indicadorRotulo}>
              <Icone nome="calendario" /> Último lançamento
            </span>
            <span className={`${css.indicadorValor} ${css.indicadorValorMenor}`}>{ultimo ? formatarData(ultimo.ocorridoEm) : '—'}</span>
            <span className={css.indicadorDetalhe}>{ultimo ? NOME_TIPO[ultimo.tipo] : 'Nenhum lançamento ainda'}</span>
          </div>
          <div className={css.indicador}>
            <span className={css.indicadorRotulo}>
              <Icone nome="lista" /> Cobrança
            </span>
            <span className={`${css.indicadorValor} ${css.indicadorValorMenor}`}>{cliente.cicloCobranca === 'SEMANAL' ? 'Semanal' : 'À vista'}</span>
            <span className={css.indicadorDetalhe}>{cliente.cicloCobranca === 'SEMANAL' ? 'Extrato de terça a segunda' : 'Paga na hora'}</span>
          </div>
        </section>

        <div className={`${css.abas} ${css.naoImprimir}`} role="tablist">
          {ABAS.map((a) => (
            <button
              key={a.id}
              type="button"
              role="tab"
              aria-selected={aba === a.id}
              className={`${css.aba}${aba === a.id ? ` ${css.abaAtiva}` : ''}`}
              onClick={() => mudarParams({ aba: a.id === 'extrato' ? null : a.id })}
            >
              {a.rotulo}
            </button>
          ))}
        </div>

        {aba === 'extrato' && (
          <ExtratoSemanal key={versaoExtrato} cliente={cliente} semana={semana} aoMudarSemana={(d) => mudarParams({ semana: d })} />
        )}
        {aba === 'historico' &&
          (lanc.erro ? (
            <Aviso tipo="erro" acao={<Botao variante="secundario" onClick={lanc.recarregar}>Tentar de novo</Botao>}>
              {lanc.erro}
            </Aviso>
          ) : !lanc.dados ? (
            <Carregando />
          ) : (
            <Historico clienteId={cliente.id} lancamentos={lanc.dados} aoMudar={recarregarTudo} />
          ))}
        {aba === 'dados' && <DadosCliente cliente={cliente} aoMudar={recarregarTudo} />}
      </div>

      {saldoInicialAberto && (
        <ModalSaldoInicial
          clienteId={cliente.id}
          aoFechar={() => setSaldoInicialAberto(false)}
          aoSalvar={() => {
            setSaldoInicialAberto(false);
            recarregarTudo();
          }}
        />
      )}
    </>
  );
}

function DadosCliente({ cliente, aoMudar }: { cliente: Cliente; aoMudar: () => void }) {
  const { pode } = useSessao();
  const avisos = useAvisos();
  const [editando, setEditando] = useState(false);
  const [confirmarAtivo, setConfirmarAtivo] = useState(false);
  const [salvando, setSalvando] = useState(false);

  async function trocarAtivo() {
    setSalvando(true);
    try {
      await api('PATCH', `/api/clientes/${cliente.id}`, { ativo: !cliente.ativo });
      avisos.sucesso(cliente.ativo ? 'Cliente desativado' : 'Cliente reativado');
      setConfirmarAtivo(false);
      aoMudar();
    } catch (x) {
      avisos.erro(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  if (editando)
    return (
      <FormCliente
        cliente={cliente}
        aoCancelar={() => setEditando(false)}
        aoSalvar={() => {
          setEditando(false);
          aoMudar();
        }}
      />
    );

  const linhas: [string, string | null, boolean?][] = [
    ['Tipo', cliente.tipo === 'ATACADO' ? 'Atacado' : 'Varejo'],
    ['Cobrança', cliente.cicloCobranca === 'SEMANAL' ? 'Semanal (extrato na segunda)' : 'À vista'],
    ['Responsável', cliente.responsavel],
    ['Telefone', cliente.telefone],
    ['CPF / CNPJ', cliente.documento],
    ['Cadastrado em', formatarData(cliente.criadoEm)],
    ['Endereço', cliente.endereco, true],
    ['Observação', cliente.observacao, true],
  ];

  return (
    <section className={`painel ${css.estreito}`}>
      <div className="painel__cabecalho">
        <h2 className="painel__titulo">Dados do cliente</h2>
        <span className={`selo ${cliente.ativo ? 'selo--ok' : 'selo--perigo'}`}>{cliente.ativo ? 'Ativo' : 'Inativo'}</span>
      </div>
      <div className="painel__corpo">
        <dl className={css.dados}>
          {linhas.map(([r, v, largo]) => (
            <div key={r} className={`${css.dado}${largo ? ` ${css.dadoLargo}` : ''}`}>
              <dt>{r}</dt>
              <dd>{v || <span className="texto-suave">—</span>}</dd>
            </div>
          ))}
        </dl>
      </div>
      {pode('cliente.editar') && (
        <div className={css.rodapePainel}>
          <Botao variante={cliente.ativo ? 'discreto' : 'secundario'} onClick={() => setConfirmarAtivo(true)}>
            {cliente.ativo ? 'Desativar cliente' : 'Reativar cliente'}
          </Botao>
          <Botao onClick={() => setEditando(true)}>Editar dados</Botao>
        </div>
      )}
      <Modal
        aberto={confirmarAtivo}
        titulo={cliente.ativo ? 'Desativar cliente?' : 'Reativar cliente?'}
        aoFechar={() => setConfirmarAtivo(false)}
        rodape={
          <>
            <Botao variante="discreto" onClick={() => setConfirmarAtivo(false)}>
              Cancelar
            </Botao>
            <Botao variante={cliente.ativo ? 'perigo' : 'primario'} carregando={salvando} onClick={() => void trocarAtivo()}>
              {cliente.ativo ? 'Desativar' : 'Reativar'}
            </Botao>
          </>
        }
      >
        {cliente.ativo ? (
          <p>
            {cliente.nome} some da busca de entregas e pagamentos. Nada é apagado: o histórico e o saldo continuam guardados, e dá para reativar
            depois.
          </p>
        ) : (
          <p>{cliente.nome} volta a aparecer na busca de entregas e pagamentos.</p>
        )}
      </Modal>
    </section>
  );
}
