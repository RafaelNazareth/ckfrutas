import { useCallback, useEffect, useMemo, useState } from 'react';
import { Janela } from '../componentes/Janela.tsx';
import { Foto } from '../componentes/Foto.tsx';
import { IconeCadeado, IconeCheck, IconeConversa, IconeCopiar, IconeRelogio } from '../componentes/Icones.tsx';
import { useLoja } from '../estado.tsx';
import { dataHora, dinheiro } from '../formatos.ts';
import { resolverFotoUrl } from '../logica/foto.ts';
import { textoQuantidade } from '../logica/carrinho.ts';
import { matrizQr } from '../logica/qr.ts';
import { etapasDoPedido, pedidoEncerrado, rotuloStatus, tempoParaPagar } from '../logica/pedido.ts';
import type { PedidoPublico, StatusPedido } from '../logica/tipos.ts';
import { LOJA, linkWhatsAppLoja } from '../loja.ts';
import { imprimirHtml } from '../logica/imprimir.ts';
import { htmlComprovantePedido } from '@frutas/dominio';
import { MODO_DEMONSTRACAO, servico, type RespostaPedido } from '../servico.ts';

/** Enquanto o pedido anda, o site pergunta à API de tempos em tempos (a loja muda o status no painel). */
const ATUALIZAR_MS = 10_000;
const API = import.meta.env.VITE_API_URL as string | undefined;

/** O que a pessoa precisa saber em cada etapa, em uma frase. */
const EXPLICACAO: Record<StatusPedido, string> = {
  AGUARDANDO_PAGAMENTO: 'Seus produtos estão guardados. Assim que o pagamento for aprovado, a loja começa a separar.',
  PAGO: 'Recebemos o pagamento. Seu pedido entrou na fila de separação.',
  SEPARANDO: 'A equipe está escolhendo e pesando seus produtos agora.',
  A_CAMINHO: 'Seu pedido saiu para entrega. Fique de olho no WhatsApp.',
  PRONTO_RETIRADA: 'Seu pedido está pronto. É só passar na loja e informar o número do pedido.',
  ENTREGUE: 'Pedido entregue. Obrigado por comprar na CK Frutas.',
  CANCELADO: 'Este pedido foi cancelado pela loja. Se você já pagou, a loja devolve o valor.',
  EXPIRADO: 'O prazo para pagar acabou e os produtos voltaram para a vitrine. Se ainda quiser, faça um novo pedido.',
};

export function PaginaPedido({ codigo }: { codigo: string }) {
  const { fotoDe } = useLoja();
  const [r, setR] = useState<RespostaPedido | null | undefined>(undefined);
  const [ocupado, setOcupado] = useState(false);
  const [checkout, setCheckout] = useState(false);
  const [recusado, setRecusado] = useState(false);

  const carregar = useCallback(async () => setR(await servico.pedido(codigo)), [codigo]);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  useEffect(() => {
    if (!r || pedidoEncerrado(r.pedido.status)) return;
    const t = setInterval(() => void carregar(), ATUALIZAR_MS);
    return () => clearInterval(t);
  }, [r, carregar]);

  async function acao(f: () => Promise<RespostaPedido>) {
    setOcupado(true);
    try {
      setR(await f());
    } finally {
      setOcupado(false);
    }
  }

  if (r === undefined) return <p className="carregando">Carregando pedido…</p>;
  if (r === null) {
    return (
      <section className="estado">
        <h1>Pedido não encontrado</h1>
        <p>Confira o link. {MODO_DEMONSTRACAO && 'Na demonstração, o pedido fica só no aparelho em que foi feito.'}</p>
        <a className="botao" href="#/">
          Ver produtos
        </a>
      </section>
    );
  }

  const { pedido, cobranca } = r;
  const aguardando = pedido.status === 'AGUARDANDO_PAGAMENTO';
  const encerradoSemEntrega = pedido.status === 'CANCELADO' || pedido.status === 'EXPIRADO';
  const whats = linkWhatsAppLoja(`Olá! Sobre o meu pedido nº ${pedido.numero} no site.`);

  return (
    <div className="acompanhar">
      <header className={`acompanhar__cabeca ${encerradoSemEntrega ? 'acompanhar__cabeca--encerrado' : ''}`}>
        <p className="acompanhar__numero">
          Pedido nº {pedido.numero}, feito em {dataHora(pedido.criadoEm)}
        </p>
        <h1>{aguardando ? 'Falta só o pagamento' : rotuloStatus(pedido.status)}</h1>
        <p className="acompanhar__explica">{EXPLICACAO[pedido.status]}</p>
        {!encerradoSemEntrega && <Progresso pedido={pedido} />}
      </header>

      <div className="acompanhar__corpo">
        <div className="acompanhar__principal">
          {aguardando && cobranca?.tipo === 'PIX' && (
            <section className="cartao-pix" aria-labelledby="pix-titulo">
              <div className="cartao-pix__qr">
                <QrPix texto={cobranca.copiaECola} simulado={cobranca.simulada} />
              </div>
              <div className="cartao-pix__texto">
                <h2 id="pix-titulo">Pague com Pix</h2>
                <p className="cartao-pix__valor">{dinheiro(pedido.totalCentavos)}</p>
                {pedido.reservaAte && <Contagem ate={pedido.reservaAte} aoAcabar={() => void carregar()} />}
                <ol className="cartao-pix__passos">
                  <li>Abra o app do seu banco e escolha Pix.</li>
                  <li>Leia o QR Code ou cole o código abaixo.</li>
                  <li>Confirme. Esta página atualiza sozinha.</li>
                </ol>
                <CopiaECola codigo={cobranca.copiaECola} />
                {cobranca.confirmacaoManual && (
                  <p className="nota">
                    Depois de pagar, a loja confere o Pix e confirma o seu pedido. Esta página atualiza sozinha.
                    {linkWhatsAppLoja('') && ' Se quiser agilizar, mande o comprovante pelo WhatsApp da loja.'}
                  </p>
                )}
                {cobranca.simulada && (
                  <p className="nota nota--demo">
                    Pix de teste: o QR Code abre na câmera e mostra o pedido e o valor, mas nenhum banco aceita. Para seguir, use “Simular pagamento aprovado”.
                  </p>
                )}
              </div>
            </section>
          )}
          {aguardando && cobranca?.tipo === 'CARTAO' && (
            <section className="cartao-pix" aria-labelledby="cartao-titulo">
              <div className="cartao-pix__texto">
                <h2 id="cartao-titulo">Pague com cartão</h2>
                <p className="cartao-pix__valor">{dinheiro(pedido.totalCentavos)}</p>
                {pedido.reservaAte && <Contagem ate={pedido.reservaAte} aoAcabar={() => void carregar()} />}
                <p className="cartao-pix__passos-texto">Você vai para a página segura do banco. Os dados do cartão são digitados lá e nunca passam pela loja.</p>
                {cobranca.urlPagamento ? (
                  <a className="botao botao--largo botao--grande" href={cobranca.urlPagamento}>
                    Ir para a página segura de pagamento
                  </a>
                ) : (
                  cobranca.simulada && (
                    <button type="button" className="botao botao--largo botao--grande" onClick={() => setCheckout(true)}>
                      Ir para a página segura de pagamento
                    </button>
                  )
                )}
                {recusado && (
                  <p className="aviso aviso--erro" role="alert">
                    O banco recusou o pagamento. Nada foi cobrado. Tente de novo ou faça um novo pedido com Pix.
                  </p>
                )}
              </div>
            </section>
          )}
          {aguardando && cobranca?.tipo === 'LINK' && (
            <section className="cartao-pix" aria-labelledby="link-titulo">
              <div className="cartao-pix__texto">
                <h2 id="link-titulo">{cobranca.forma === 'PIX' ? 'Pague com Pix' : 'Pague com cartão de crédito'}</h2>
                <p className="cartao-pix__valor">{dinheiro(pedido.totalCentavos)}</p>
                {pedido.reservaAte && <Contagem ate={pedido.reservaAte} aoAcabar={() => void carregar()} />}
                <p className="cartao-pix__passos-texto">
                  {cobranca.forma === 'PIX'
                    ? 'Você vai para a página segura da InfinitePay, que mostra o QR Code e o código Pix. Depois de pagar, volte para cá: o pedido é confirmado sozinho.'
                    : 'Você vai para a página segura da InfinitePay. O cartão é digitado lá e nunca passa pela loja. Dá para parcelar.'}
                </p>
                <a className="botao botao--largo botao--grande" href={cobranca.urlPagamento}>
                  Ir para a página segura de pagamento
                </a>
                <p className="nota">Na página de pagamento você também pode trocar entre Pix e cartão.</p>
              </div>
            </section>
          )}
          {aguardando && cobranca?.simulada && cobranca.tipo === 'PIX' && (
            <button type="button" className="botao botao--largo botao--secundario" disabled={ocupado} onClick={() => void acao(() => servico.simularPagamento(pedido.codigo))}>
              Simular pagamento aprovado
            </button>
          )}
          {servico.avancarComoLoja && !aguardando && !pedidoEncerrado(pedido.status) && (
            <button type="button" className="botao botao--largo botao--secundario" disabled={ocupado} onClick={() => void acao(() => servico.avancarComoLoja!(pedido.codigo))}>
              Demonstração: avançar como a loja
            </button>
          )}

          {!aguardando && !pedidoEncerrado(pedido.status) && (
            <p className="nota nota--caixa">
              Se a loja ficar sem internet, seu pedido continua guardado e aparece para a equipe assim que a conexão voltar. Os avisos chegam pelo WhatsApp.
            </p>
          )}

          <section className="bloco" aria-labelledby="entrega-titulo">
            <h2 id="entrega-titulo">{pedido.entrega.tipo === 'ENTREGA' ? 'Entrega' : 'Retirada na loja'}</h2>
            <p>{pedido.entrega.tipo === 'ENTREGA' ? pedido.entrega.endereco : 'Retire na loja quando o pedido estiver pronto. Informe o número do pedido no balcão.'}</p>
            <p className="nota">Em nome de {pedido.cliente.nome}</p>
          </section>

          {whats && (
            <a className="botao botao--secundario" href={whats} target="_blank" rel="noreferrer">
              <IconeConversa tamanho={18} /> Falar com a loja no WhatsApp
            </a>
          )}
        </div>

        {aguardando && cobranca?.tipo === 'CARTAO' && cobranca.simulada && (
          <CheckoutSimulado
            aberto={checkout}
            valor={pedido.totalCentavos}
            numero={pedido.numero}
            ocupado={ocupado}
            aoFechar={() => setCheckout(false)}
            aoAprovar={() => {
              setRecusado(false);
              setCheckout(false);
              void acao(() => servico.simularPagamento(pedido.codigo));
            }}
            aoRecusar={() => {
              setCheckout(false);
              setRecusado(true);
            }}
          />
        )}

        <aside className="resumo" aria-labelledby="itens-titulo">
          <h2 id="itens-titulo">Itens do pedido</h2>
          <ul className="resumo__itens">
            {pedido.itens.map((i) => {
              const foto = resolverFotoUrl((i as { fotoUrl?: string | null }).fotoUrl, API) ?? fotoDe(i.produtoId);
              return (
                <li key={i.produtoId}>
                  <span className="resumo__foto">
                    <Foto nome={i.nome} url={foto} />
                  </span>
                  <span className="resumo__nome">
                    {i.nome}
                    <small>
                      {textoQuantidade(i, i.quantidadeMilesimos)} × {dinheiro(i.precoUnitarioCentavos)}
                    </small>
                  </span>
                  <span className="resumo__valor">{dinheiro(i.totalCentavos)}</span>
                </li>
              );
            })}
          </ul>
          <dl className="resumo__contas">
            <div>
              <dt>Produtos</dt>
              <dd>{dinheiro(pedido.subtotalCentavos)}</dd>
            </div>
            <div>
              <dt>{pedido.entrega.tipo === 'ENTREGA' ? 'Entrega' : 'Retirada'}</dt>
              <dd>{pedido.entrega.tipo === 'ENTREGA' ? dinheiro(pedido.entrega.taxaCentavos) : 'Grátis'}</dd>
            </div>
            {(pedido.descontoCentavos ?? 0) > 0 && (
              <div>
                <dt>Desconto{pedido.cupom ? ` (${pedido.cupom})` : ''}</dt>
                <dd>− {dinheiro(pedido.descontoCentavos)}</dd>
              </div>
            )}
            <div className="resumo__total">
              <dt>Total</dt>
              <dd>{dinheiro(pedido.totalCentavos)}</dd>
            </div>
          </dl>
          {pedido.temItemPorPeso && <p className="nota">Itens por quilo: a diferença da pesagem é acertada com você pela loja.</p>}
          {!aguardando && !encerradoSemEntrega && (
            <button type="button" className="botao botao--secundario botao--largo" onClick={() => imprimirHtml(htmlComprovantePedido(pedido, LOJA.nome))}>
              Imprimir comprovante (sem valor fiscal)
            </button>
          )}
          <a className="link" href="#/">
            Voltar para a loja
          </a>
        </aside>
      </div>
    </div>
  );
}

function Progresso({ pedido }: { pedido: Pick<PedidoPublico, 'status' | 'entrega'> }) {
  return (
    <ol className="progresso" aria-label="Andamento do pedido">
      {etapasDoPedido(pedido).map((e) => (
        <li key={e.status} className={`${e.feito ? 'progresso--feito' : ''} ${e.atual ? 'progresso--atual' : ''}`} aria-current={e.atual ? 'step' : undefined}>
          <span className="progresso__ponto" aria-hidden="true">
            {e.feito && <IconeCheck tamanho={14} />}
          </span>
          <span className="progresso__rotulo">{e.rotulo}</span>
        </li>
      ))}
    </ol>
  );
}

function Contagem({ ate, aoAcabar }: { ate: string; aoAcabar: () => void }) {
  const [agora, setAgora] = useState(() => Date.now());
  const t = tempoParaPagar(ate, agora);
  useEffect(() => {
    if (t.acabou) {
      aoAcabar();
      return;
    }
    const id = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(id);
  }, [t.acabou, aoAcabar]);
  return (
    <p className="contagem" role="timer" aria-live="off">
      <IconeRelogio tamanho={18} />
      {t.acabou ? 'Prazo encerrado' : <>Pague em até <strong>{t.texto}</strong></>}
    </p>
  );
}

function CopiaECola({ codigo }: { codigo: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <div className="copia">
      <label htmlFor="pix-codigo" className="visualmente-oculto">
        Código Pix copia e cola
      </label>
      <input id="pix-codigo" readOnly value={codigo} onFocus={(e) => e.target.select()} />
      <button
        type="button"
        className="botao"
        onClick={() =>
          void navigator.clipboard?.writeText(codigo).then(
            () => {
              setCopiado(true);
              setTimeout(() => setCopiado(false), 2500);
            },
            () => setCopiado(false),
          )
        }
      >
        {copiado ? <IconeCheck tamanho={18} /> : <IconeCopiar tamanho={18} />}
        {copiado ? 'Copiado' : 'Copiar código'}
      </button>
    </div>
  );
}

/** QR Code de verdade, desenhado em SVG a partir do "copia e cola" da cobrança. */
function QrPix({ texto, simulado }: { texto: string; simulado: boolean }) {
  const m = useMemo(() => matrizQr(texto), [texto]);
  const n = m.length;
  const d = m.flatMap((linha, y) => linha.map((escuro, x) => (escuro ? `M${x} ${y}h1v1h-1z` : ''))).join('');
  return (
    <svg className="qr" viewBox={`-4 -4 ${n + 8} ${n + 8}`} role="img" aria-label={simulado ? 'QR Code do Pix de teste (não paga)' : 'QR Code do Pix'} shapeRendering="crispEdges">
      <rect x="-4" y="-4" width={n + 8} height={n + 8} fill="#fff" />
      <path d={d} fill="#141414" />
    </svg>
  );
}

/**
 * Página de pagamento do banco, SIMULADA (só com o gateway de teste). Não tem campo de cartão de propósito:
 * no gateway real, o cartão é digitado na página do banco (urlPagamento), nunca no site da loja.
 */
function CheckoutSimulado({
  aberto,
  valor,
  numero,
  ocupado,
  aoFechar,
  aoAprovar,
  aoRecusar,
}: {
  aberto: boolean;
  valor: number;
  numero: number;
  ocupado: boolean;
  aoFechar: () => void;
  aoAprovar: () => void;
  aoRecusar: () => void;
}) {
  return (
    <Janela aberta={aberto} aoFechar={aoFechar} rotulo="Página de pagamento do banco (simulação)">
      <div className="checkout-sim">
        <p className="checkout-sim__faixa">Ambiente de teste: nenhum cartão é cobrado</p>
        <div className="checkout-sim__corpo">
          <p className="checkout-sim__banco">
            <IconeCadeado tamanho={18} /> Pagamento seguro do banco
          </p>
          <dl className="checkout-sim__dados">
            <div>
              <dt>Loja</dt>
              <dd>CK Frutas</dd>
            </div>
            <div>
              <dt>Pedido</dt>
              <dd>nº {numero}</dd>
            </div>
            <div>
              <dt>Valor</dt>
              <dd className="checkout-sim__valor">{dinheiro(valor)}</dd>
            </div>
          </dl>
          <p className="nota">
            Com o gateway real, aqui ficaria o formulário do banco para digitar o cartão. Nesta simulação, escolha o resultado que o banco devolveria.
          </p>
          <div className="checkout-sim__acoes">
            <button type="button" className="botao botao--grande" disabled={ocupado} onClick={aoAprovar}>
              <IconeCheck tamanho={18} /> Aprovar pagamento
            </button>
            <button type="button" className="botao botao--grande botao--secundario" disabled={ocupado} onClick={aoRecusar}>
              Recusar pagamento
            </button>
          </div>
          <button type="button" className="link" onClick={aoFechar}>
            Voltar para a loja sem pagar
          </button>
        </div>
      </div>
    </Janela>
  );
}
