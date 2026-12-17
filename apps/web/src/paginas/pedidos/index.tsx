import { useEffect, useState } from 'react';
import { api, mensagemDeErro } from '../../api/cliente.ts';
import { AreaTexto, Aviso, Botao, CabecalhoPagina, Carregando, FotoProduto, Modal, useAvisos } from '../../componentes/index.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { formatarDataHora, formatarDinheiro, formatarHora, formatarQuantidade } from '../../formatos.ts';
import type { StatusPedido } from '@frutas/dominio';
import {
  contarAba,
  linkWhatsAppCliente,
  mensagemDoStatus,
  pedidosDaAba,
  ROTULO_ACAO,
  seloDoStatus,
  type Aba,
  type PedidoPainel,
  type ResumoPedidos,
} from './logica.ts';
import css from './Pedidos.module.css';
import { htmlComprovantePedido } from '@frutas/dominio';
import { imprimirHtml } from '../../imprimir.ts';
import { NOME_EMPRESA } from '../../marca.ts';

/** A loja confere os pedidos novos sozinha (o site vende enquanto o caixa trabalha). */
const ATUALIZAR_MS = 20_000;

const ABAS: { id: Aba; rotulo: string }[] = [
  { id: 'FAZER', rotulo: 'A fazer' },
  { id: 'PAGAMENTO', rotulo: 'Aguardando pagamento' },
  { id: 'CONCLUIDOS', rotulo: 'Concluídos' },
];

/** Rota /pedidos: pedidos feitos no site (loja online). */
export function PaginaPedidos() {
  const lista = useConsulta<{ pedidos: PedidoPainel[] }>('/api/pedidos');
  const resumo = useConsulta<ResumoPedidos>('/api/pedidos/resumo');
  const [aba, setAba] = useState<Aba>('FAZER');
  const [cancelando, setCancelando] = useState<PedidoPainel | null>(null);
  const [motivo, setMotivo] = useState('');
  const [mudando, setMudando] = useState<string | null>(null);
  const avisos = useAvisos();
  const { pode } = useSessao();

  const { recarregar: recarregarLista } = lista;
  const { recarregar: recarregarResumo } = resumo;
  useEffect(() => {
    const t = setInterval(() => {
      recarregarLista();
      recarregarResumo();
    }, ATUALIZAR_MS);
    return () => clearInterval(t);
  }, [recarregarLista, recarregarResumo]);

  async function mudarStatus(p: PedidoPainel, status: StatusPedido, motivoCancelamento?: string) {
    setMudando(p.id);
    try {
      await api('POST', `/api/pedidos/${p.id}/status`, { status, ...(motivoCancelamento ? { motivo: motivoCancelamento } : {}) });
      avisos.sucesso(`Pedido nº ${p.numero}: ${ROTULO_ACAO[status]?.toLowerCase() ?? 'atualizado'}`);
      recarregarLista();
      recarregarResumo();
    } catch (e) {
      avisos.erro(mensagemDeErro(e));
    } finally {
      setMudando(null);
    }
  }

  async function confirmarPix(p: PedidoPainel) {
    const ok = window.confirm(
      `Confirma que o Pix de ${formatarDinheiro(p.totalCentavos)} do pedido nº ${p.numero} (procure CKPEDIDO${p.numero} no extrato) caiu na conta?`,
    );
    if (!ok) return;
    setMudando(p.id);
    try {
      await api('POST', `/api/pedidos/${p.id}/confirmar-pagamento`);
      avisos.sucesso(`Pedido nº ${p.numero}: pagamento confirmado. Já pode separar.`);
      recarregarLista();
      recarregarResumo();
    } catch (e) {
      avisos.erro(mensagemDeErro(e));
    } finally {
      setMudando(null);
    }
  }

  const pedidos = lista.dados?.pedidos ?? [];
  const daAba = pedidosDaAba(pedidos, aba);
  const r = resumo.dados;

  return (
    <div className={css.pagina}>
      <CabecalhoPagina
        titulo="Pedidos do site"
        subtitulo="Pedidos da loja online. Atualiza sozinho a cada 20 segundos."
        acoes={
          <Botao
            variante="secundario"
            onClick={() => {
              recarregarLista();
              recarregarResumo();
            }}
          >
            Atualizar agora
          </Botao>
        }
      />

      {r && (
        <div className={css.numeros}>
          <div className={r.novosASeparar > 0 ? css.numeroDestaque : ''}>
            <span>Novos para separar</span>
            <strong className="numero">{r.novosASeparar}</strong>
          </div>
          <div>
            <span>Pagos hoje no site</span>
            <strong className="numero">{r.quantidadePagosHoje}</strong>
          </div>
          <div>
            <span>Vendido hoje no site</span>
            <strong className="numero">{formatarDinheiro(r.totalPagoHojeCentavos)}</strong>
          </div>
        </div>
      )}

      <div className={css.abas} role="tablist" aria-label="Situação dos pedidos">
        {ABAS.map((a) => (
          <button key={a.id} type="button" role="tab" aria-selected={aba === a.id} className={css.aba} onClick={() => setAba(a.id)}>
            {a.rotulo} <span className={css.contagem}>{contarAba(pedidos, a.id)}</span>
          </button>
        ))}
      </div>

      {lista.erro && <Aviso tipo="erro">{lista.erro}</Aviso>}
      {lista.carregando && !lista.dados && <Carregando />}
      {lista.dados && daAba.length === 0 && (
        <p className={css.vazio}>
          {aba === 'FAZER' ? 'Nenhum pedido para separar agora. Quando alguém pagar no site, ele aparece aqui.' : 'Nada por aqui.'}
        </p>
      )}

      <ul className={css.lista}>
        {daAba.map((p) => {
          const whats = linkWhatsAppCliente(p.cliente.telefone, p.numero);
          const avancos = p.proximosStatus.filter((s) => s !== 'CANCELADO');
          const aviso = mensagemDoStatus(p);
          const whatsAviso = aviso ? linkWhatsAppCliente(p.cliente.telefone, p.numero, aviso) : null;
          return (
            <li key={p.id} className={css.pedido}>
              <header className={css.pedidoTopo}>
                <div>
                  <h2 className={css.pedidoTitulo}>
                    Pedido nº {p.numero} · {p.cliente.nome}
                  </h2>
                  <p className={css.pedidoSub}>
                    {formatarDataHora(p.criadoEm)} · {p.pagamento === 'PIX' ? 'Pix' : 'Cartão'} ·{' '}
                    {p.entrega.tipo === 'ENTREGA' ? 'Entrega' : 'Retirada na loja'}
                  </p>
                </div>
                <span className={`selo selo--${seloDoStatus(p.status) === 'neutro' ? 'uva' : seloDoStatus(p.status)}`}>{p.rotuloStatus}</span>
              </header>

              <div className={css.pedidoCorpo}>
                <ul className={css.itens}>
                  {p.itens.map((i) => (
                    <li key={i.produtoId}>
                      <FotoProduto nome={i.nome} fotoUrl={i.fotoUrl} />
                      <span className={css.itemQtd}>{formatarQuantidade(i.quantidadeMilesimos, i.unidade)}</span>
                      <span className={css.itemNome}>{i.nome}</span>
                      <span className="numero">{formatarDinheiro(i.totalCentavos)}</span>
                    </li>
                  ))}
                </ul>
                <dl className={css.dados}>
                  <div>
                    <dt>Total</dt>
                    <dd className="numero">
                      <strong>{formatarDinheiro(p.totalCentavos)}</strong>
                      {p.entrega.taxaCentavos > 0 && <> (entrega {formatarDinheiro(p.entrega.taxaCentavos)})</>}
                    </dd>
                  </div>
                  {(p.descontoCentavos ?? 0) > 0 && (
                    <div>
                      <dt>Cupom</dt>
                      <dd>
                        {p.cupom}: − <span className="numero">{formatarDinheiro(p.descontoCentavos)}</span>
                      </dd>
                    </div>
                  )}
                  {p.entrega.endereco && (
                    <div>
                      <dt>Endereço</dt>
                      <dd>{p.entrega.endereco}</dd>
                    </div>
                  )}
                  <div>
                    <dt>WhatsApp</dt>
                    <dd>
                      {whats ? (
                        <a href={whats} target="_blank" rel="noreferrer">
                          {p.cliente.telefone}
                        </a>
                      ) : (
                        p.cliente.telefone
                      )}
                    </dd>
                  </div>
                  {p.observacao && (
                    <div>
                      <dt>Observação</dt>
                      <dd>{p.observacao}</dd>
                    </div>
                  )}
                  {p.temItemPorPeso && (
                    <div>
                      <dt>Peso</dt>
                      <dd>Tem item por quilo: confira a pesagem e acerte a diferença com o cliente.</dd>
                    </div>
                  )}
                  {p.status === 'AGUARDANDO_PAGAMENTO' && p.reservaAte && (
                    <div>
                      <dt>Reserva</dt>
                      <dd>Estoque guardado até {formatarHora(p.reservaAte)}. Sem pagamento, volta sozinho para a vitrine.</dd>
                    </div>
                  )}
                  {p.cancelamento && (
                    <div>
                      <dt>Cancelamento</dt>
                      <dd>{p.cancelamento.motivo}</dd>
                    </div>
                  )}
                </dl>
              </div>

              {p.estornoPendente && (
                <Aviso tipo="erro">Este pedido foi pago e cancelado: devolva o valor ao cliente pelo banco/gateway.</Aviso>
              )}

              {p.status !== 'AGUARDANDO_PAGAMENTO' && p.status !== 'EXPIRADO' && p.status !== 'CANCELADO' && (
                <div className={css.acoes}>
                  <button type="button" className="botao botao--discreto" onClick={() => imprimirHtml(htmlComprovantePedido(p, NOME_EMPRESA))}>
                    Imprimir comprovante (sem valor fiscal)
                  </button>
                </div>
              )}

              {whatsAviso && (
                <div className={css.avisoCliente}>
                  <p>
                    <strong>Avise o cliente:</strong> “{aviso}”
                  </p>
                  <a className="botao botao--discreto" href={whatsAviso} target="_blank" rel="noreferrer">
                    Enviar no WhatsApp
                  </a>
                </div>
              )}

              {p.podeConfirmarPagamento && pode('pedido.confirmar_pagamento') && (
                <div className={css.acoes}>
                  <Botao icone="dinheiro" carregando={mudando === p.id} onClick={() => void confirmarPix(p)}>
                    Confirmar recebimento do Pix
                  </Botao>
                </div>
              )}

              {p.proximosStatus.length > 0 && (
                <div className={css.acoes}>
                  {avancos.map((s) => (
                    <Botao key={s} carregando={mudando === p.id} onClick={() => void mudarStatus(p, s)}>
                      {ROTULO_ACAO[s] ?? s}
                    </Botao>
                  ))}
                  {p.proximosStatus.includes('CANCELADO') && (
                    <Botao
                      variante="discreto"
                      onClick={() => {
                        setMotivo('');
                        setCancelando(p);
                      }}
                    >
                      Cancelar pedido
                    </Botao>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <Modal
        aberto={!!cancelando}
        titulo={cancelando ? `Cancelar o pedido nº ${cancelando.numero}?` : ''}
        aoFechar={() => setCancelando(null)}
        rodape={
          <>
            <Botao variante="secundario" onClick={() => setCancelando(null)}>
              Voltar
            </Botao>
            <Botao
              variante="perigo"
              disabled={!motivo.trim()}
              onClick={() => {
                if (!cancelando) return;
                const p = cancelando;
                setCancelando(null);
                void mudarStatus(p, 'CANCELADO', motivo.trim());
              }}
            >
              Cancelar pedido
            </Botao>
          </>
        }
      >
        <p>Os produtos voltam para o estoque.{cancelando && cancelando.status !== 'AGUARDANDO_PAGAMENTO' && ' O pedido já foi pago: depois devolva o valor ao cliente.'}</p>
        <AreaTexto rotulo="Motivo (o cliente vê que foi cancelado)" value={motivo} onChange={(e) => setMotivo(e.target.value)} data-autofoco />
      </Modal>
    </div>
  );
}
