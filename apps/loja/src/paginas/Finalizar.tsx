import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { DISTANCIA_PADRAO_ENTREGA_KM } from '@frutas/dominio';
import { Foto } from '../componentes/Foto.tsx';
import { IconeCartao, IconeEntrega, IconeLoja, IconePix, IconeVoltar } from '../componentes/Icones.tsx';
import { useLoja } from '../estado.tsx';
import { dinheiro } from '../formatos.ts';
import { textoQuantidade } from '../logica/carrinho.ts';
import { mascaraTelefone, montarNovoPedido, validarDados, type DadosPedido, type ErrosDados } from '../logica/pedido.ts';
import { irPara } from '../rota.ts';
import { novoId } from '../id.ts';
import { ErroSemEstoque, servico, type CupomValido } from '../servico.ts';
import { LOJA, opcoesDoSite, taxaEntregaSite } from '../loja.ts';
import { dadosIniciaisDoPedido, dadosParaLembrar, EsquecerDados } from '../componentes/EsquecerDados.tsx';
import { pedidoParaGuardar } from '../logica/repetir.ts';

export function PaginaFinalizar() {
  const { linhas, carrinho, subtotalCentavos, guardarPedido, esvaziar, catalogo, saiuDoCarrinho, tirarDoCarrinho, recarregarCatalogo, abrirCarrinho } = useLoja();
  const opcoes = opcoesDoSite();
  // Dados lembrados do último pedido, respeitando o que a loja deixa ligado hoje (retirada/entrega, Pix/cartão).
  const [d, setD] = useState<DadosPedido>(() => {
    const ini = dadosIniciaisDoPedido();
    return {
      ...ini,
      entrega: ini.entrega === 'RETIRADA' ? (opcoes.retirada ? 'RETIRADA' : 'ENTREGA') : opcoes.entrega ? 'ENTREGA' : 'RETIRADA',
      pagamento: ini.pagamento === 'CARTAO' && opcoes.cartao ? 'CARTAO' : opcoes.pix ? 'PIX' : 'CARTAO',
    };
  });
  const [erros, setErros] = useState<ErrosDados>({});
  const [enviando, setEnviando] = useState(false);
  const [erroEnvio, setErroEnvio] = useState<string | null>(null);
  // Mesmo identificador em todas as tentativas desta compra: reenviar não duplica o pedido.
  const idempotencia = useRef(novoId());
  const taxa = taxaEntregaSite(d.entrega);
  // Cupom de desconto (doc 32 item K): conferido na API; o pedido confere de novo ao ser criado.
  const [cupomTexto, setCupomTexto] = useState('');
  const [cupom, setCupom] = useState<CupomValido | null>(null);
  const [erroCupom, setErroCupom] = useState<string | null>(null);
  const [conferindoCupom, setConferindoCupom] = useState(false);
  // Carrinho mudou: o desconto pode mudar (percentual, mínimo); pede para aplicar de novo.
  useEffect(() => setCupom(null), [subtotalCentavos]);
  const desconto = cupom?.descontoCentavos ?? 0;
  async function aplicarCupom() {
    if (!cupomTexto.trim()) return;
    setConferindoCupom(true);
    setErroCupom(null);
    try {
      setCupom(await servico.validarCupom(cupomTexto.trim(), subtotalCentavos));
    } catch (e) {
      setCupom(null);
      setErroCupom(e instanceof Error ? e.message : 'Não foi possível conferir o cupom');
    } finally {
      setConferindoCupom(false);
    }
  }
  const faltaParaMinimo = Math.max(0, LOJA.pedidoMinimoCentavos - subtotalCentavos);
  const temPeso = linhas.some((l) => l.produto.fracionavel);

  if (!catalogo) return <p className="carregando">Carregando…</p>;
  if (linhas.length === 0) {
    return (
      <section className="estado">
        <h1>Seu carrinho está vazio</h1>
        <p>Escolha os produtos na vitrine e volte aqui para finalizar.</p>
        <a className="botao" href="#/">
          Ver produtos
        </a>
      </section>
    );
  }

  function campo<K extends keyof DadosPedido>(k: K, v: DadosPedido[K]) {
    setD((x) => ({ ...x, [k]: v }));
    if (erros[k as keyof ErrosDados]) setErros((e) => ({ ...e, [k]: undefined }));
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const encontrados = validarDados(d);
    setErros(encontrados);
    if (Object.keys(encontrados).length) {
      setTimeout(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
      return;
    }
    setEnviando(true);
    setErroEnvio(null);
    try {
      const itens = carrinho.filter((i) => linhas.some((l) => l.produto.id === i.produtoId));
      const novo = montarNovoPedido(d, itens, idempotencia.current);
      if (cupom) novo.cupom = cupom.codigo;
      const { pedido } = await servico.criarPedido(novo);
      guardarPedido(pedidoParaGuardar(pedido), dadosParaLembrar(d));
      esvaziar();
      irPara(`/pedido/${pedido.codigo}`);
    } catch (e) {
      if (e instanceof ErroSemEstoque) {
        tirarDoCarrinho(e.indisponiveis.map((i) => i.produtoId));
        void recarregarCatalogo();
        idempotencia.current = novoId();
        setErroEnvio(`Acabou enquanto você escolhia: ${e.indisponiveis.map((i) => i.nome).join(', ')}. Tiramos do carrinho. Confira o total e envie de novo.`);
      } else {
        setErroEnvio(e instanceof Error ? `Não foi possível enviar o pedido: ${e.message}. Tente de novo.` : 'Não foi possível enviar o pedido. Tente de novo.');
      }
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form className="checkout" onSubmit={(e) => void enviar(e)} noValidate>
      <div className="checkout__cabeca">
        <a className="voltar" href="#/" onClick={(e) => (e.preventDefault(), irPara('/'), abrirCarrinho())}>
          <IconeVoltar tamanho={18} /> Voltar ao carrinho
        </a>
        <h1>Finalizar pedido</h1>
      </div>

      <div className="checkout__form">
        {saiuDoCarrinho.length > 0 && <p className="aviso aviso--erro">Esgotou e saiu do carrinho: {saiuDoCarrinho.join(', ')}.</p>}

        <Etapa numero={1} titulo="Seus dados" detalhe="Usamos só para separar o pedido e avisar você.">
          <div className="campos">
            <Campo id="nome" rotulo="Nome" erro={erros.nome}>
              <input id="nome" autoComplete="name" value={d.nome} onChange={(e) => campo('nome', e.target.value)} aria-invalid={!!erros.nome} aria-describedby={erros.nome ? 'nome-erro' : undefined} />
            </Campo>
            <Campo id="telefone" rotulo="WhatsApp" dica="A loja avisa por aqui quando estiver pronto." erro={erros.telefone}>
              <input
                id="telefone"
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                placeholder="(11) 98888-7777"
                value={d.telefone}
                onChange={(e) => campo('telefone', mascaraTelefone(e.target.value))}
                aria-invalid={!!erros.telefone}
                aria-describedby={erros.telefone ? 'telefone-erro' : 'telefone-dica'}
              />
            </Campo>
          </div>
          <EsquecerDados aoEsquecer={() => setD((x) => ({ ...x, nome: '', telefone: '', endereco: '' }))} />
        </Etapa>

        <Etapa numero={2} titulo="Como quer receber?">
          <div className="opcoes" role="radiogroup" aria-label="Como quer receber">
            {opcoes.retirada && (
              <Opcao nome="entrega" marcada={d.entrega === 'RETIRADA'} aoMarcar={() => campo('entrega', 'RETIRADA')} icone={<IconeLoja tamanho={26} />} titulo="Retirar na loja" detalhe={LOJA.endereco ? `Sem taxa. ${LOJA.endereco}` : 'Sem taxa. A loja avisa quando estiver pronto.'} valor="Grátis" />
            )}
            {opcoes.entrega && (
              <Opcao
                nome="entrega"
                marcada={d.entrega === 'ENTREGA'}
                aoMarcar={() => campo('entrega', 'ENTREGA')}
                icone={<IconeEntrega tamanho={26} />}
                titulo="Receber em casa"
                detalhe={
                  LOJA.entregaObservacao ??
                  (LOJA.taxaEntregaCentavos === null ? `Taxa para até ${DISTANCIA_PADRAO_ENTREGA_KM} km. A loja confere pelo endereço.` : 'A loja confere o endereço.')
                }
                valor={dinheiro(taxaEntregaSite('ENTREGA'))}
              />
            )}
          </div>
          {d.entrega === 'ENTREGA' && (
            <Campo id="endereco" rotulo="Endereço de entrega" dica="Rua, número, bairro e complemento." erro={erros.endereco}>
              <textarea
                id="endereco"
                rows={2}
                autoComplete="street-address"
                value={d.endereco}
                onChange={(e) => campo('endereco', e.target.value)}
                aria-invalid={!!erros.endereco}
                aria-describedby={erros.endereco ? 'endereco-erro' : 'endereco-dica'}
              />
            </Campo>
          )}
        </Etapa>

        <Etapa numero={3} titulo="Pagamento">
          <div className="opcoes" role="radiogroup" aria-label="Forma de pagamento">
            {opcoes.pix && (
              <Opcao nome="pagamento" marcada={d.pagamento === 'PIX'} aoMarcar={() => campo('pagamento', 'PIX')} icone={<IconePix tamanho={26} />} titulo="Pix" detalhe="O QR Code com o valor exato aparece logo depois de fechar o pedido." />
            )}
            {opcoes.cartao && (
              <Opcao nome="pagamento" marcada={d.pagamento === 'CARTAO'} aoMarcar={() => campo('pagamento', 'CARTAO')} icone={<IconeCartao tamanho={26} />} titulo="Cartão de crédito" detalhe="Em até 12x, na página segura de pagamento. A loja não vê os dados do cartão." />
            )}
          </div>
          <Campo id="observacao" rotulo="Observação para a loja" dica="Opcional. Ex.: bananas mais verdes, por favor.">
            <textarea id="observacao" rows={2} value={d.observacao} onChange={(e) => campo('observacao', e.target.value)} aria-describedby="observacao-dica" />
          </Campo>
        </Etapa>
      </div>

      <aside className="checkout__resumo" aria-labelledby="resumo-titulo">
        <div className="resumo">
          <h2 id="resumo-titulo">Resumo do pedido</h2>
          <ul className="resumo__itens">
            {linhas.map((l) => (
              <li key={l.produto.id}>
                <span className="resumo__foto">
                  <Foto nome={l.produto.nome} url={l.produto.fotoUrl} />
                </span>
                <span className="resumo__nome">
                  {l.produto.nome}
                  <small>{textoQuantidade(l.produto, l.quantidadeMilesimos)}</small>
                </span>
                <span className="resumo__valor">{dinheiro(l.totalCentavos)}</span>
              </li>
            ))}
          </ul>
          <dl className="resumo__contas">
            <div>
              <dt>Produtos</dt>
              <dd>{dinheiro(subtotalCentavos)}</dd>
            </div>
            <div>
              <dt>{d.entrega === 'ENTREGA' ? 'Entrega' : 'Retirada na loja'}</dt>
              <dd>{d.entrega === 'ENTREGA' ? dinheiro(taxa) : 'Grátis'}</dd>
            </div>
            {cupom && (
              <div>
                <dt>Desconto ({cupom.codigo})</dt>
                <dd>− {dinheiro(desconto)}</dd>
              </div>
            )}
            <div className="resumo__total">
              <dt>Total{temPeso && ' estimado'}</dt>
              <dd>{dinheiro(subtotalCentavos - desconto + taxa)}</dd>
            </div>
          </dl>
          <div className="cupom campo">
            <label htmlFor="cupom">Cupom de desconto</label>
            <div className="cupom__linha">
              <input
                id="cupom"
                value={cupomTexto}
                onChange={(e) => {
                  setCupomTexto(e.target.value.toUpperCase());
                  setErroCupom(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void aplicarCupom();
                  }
                }}
                autoComplete="off"
                maxLength={30}
                aria-describedby={erroCupom ? 'cupom-erro' : undefined}
              />
              <button type="button" className="botao botao--secundario" onClick={() => void aplicarCupom()} disabled={conferindoCupom || !cupomTexto.trim()}>
                {conferindoCupom ? 'Conferindo…' : 'Aplicar'}
              </button>
            </div>
            {erroCupom && (
              <p id="cupom-erro" className="aviso aviso--erro" role="alert">
                {erroCupom}
              </p>
            )}
            {cupom && <p className="nota">Cupom {cupom.codigo} aplicado{cupom.descricao ? `: ${cupom.descricao}` : ''}.</p>}
          </div>
          {temPeso && <p className="nota">Itens por quilo são pesados na separação; a loja acerta a diferença com você.</p>}
          {erroEnvio && (
            <p className="aviso aviso--erro" role="alert">
              {erroEnvio}
            </p>
          )}
          {faltaParaMinimo > 0 && (
            <p className="aviso aviso--erro" role="status">
              O pedido mínimo do site é {dinheiro(LOJA.pedidoMinimoCentavos)}. Faltam {dinheiro(faltaParaMinimo)}.
            </p>
          )}
          <button type="submit" className="botao botao--largo botao--grande" disabled={enviando || faltaParaMinimo > 0}>
            {enviando ? 'Enviando pedido…' : d.pagamento === 'PIX' ? 'Fazer pedido e pagar com Pix' : 'Fazer pedido e pagar com cartão'}
          </button>
          {servico.modo === 'API' && <p className="nota nota--centro">Os produtos ficam guardados para você enquanto a loja espera o pagamento.</p>}
        </div>
      </aside>
    </form>
  );
}

function Etapa({ numero, titulo, detalhe, children }: { numero: number; titulo: string; detalhe?: string; children: ReactNode }) {
  return (
    <fieldset className="etapa">
      <legend>
        <span className="etapa__numero" aria-hidden="true">
          {numero}
        </span>
        {titulo}
      </legend>
      {detalhe && <p className="etapa__detalhe">{detalhe}</p>}
      {children}
    </fieldset>
  );
}

function Campo({ id, rotulo, dica, erro, children }: { id: string; rotulo: string; dica?: string; erro?: string | undefined; children: ReactNode }) {
  return (
    <div className={`campo ${erro ? 'campo--erro' : ''}`}>
      <label htmlFor={id}>{rotulo}</label>
      {children}
      {erro ? (
        <p className="campo__erro" id={`${id}-erro`}>
          {erro}
        </p>
      ) : (
        dica && (
          <p className="campo__dica" id={`${id}-dica`}>
            {dica}
          </p>
        )
      )}
    </div>
  );
}

function Opcao({
  nome,
  marcada,
  aoMarcar,
  icone,
  titulo,
  detalhe,
  valor,
}: {
  nome: string;
  marcada: boolean;
  aoMarcar: () => void;
  icone: ReactNode;
  titulo: string;
  detalhe: string;
  valor?: string;
}) {
  return (
    <label className={`opcao ${marcada ? 'opcao--marcada' : ''}`}>
      <input type="radio" name={nome} checked={marcada} onChange={aoMarcar} />
      <span className="opcao__icone">{icone}</span>
      <span className="opcao__texto">
        <strong>{titulo}</strong>
        <small>{detalhe}</small>
      </span>
      {valor && <span className="opcao__valor">{valor}</span>}
    </label>
  );
}
