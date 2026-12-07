import { useRef, useState, type KeyboardEvent } from 'react';
import { ErroValorInvalido, type ContaRecebimento, type FormaPagamento } from '@frutas/dominio';
import { Botao, Modal } from '../../componentes/index.ts';
import { centavosParaTexto, formatarDinheiro, textoParaCentavos } from '../../formatos.ts';
import { criarPagamento, ehCartao, faltaPagar, ROTULO_FORMA, rotuloConta, trocoDe } from './carrinho.ts';
import { acaoDoEnter, notasSugeridas, proximaConta, teclaNoCampoValor } from './teclasPagamento.ts';
import type { ClienteCaixa, PagamentoEnvio } from './tipos.ts';
import css from './Caixa.module.css';

const FORMAS: { forma: FormaPagamento; tecla: string }[] = [
  { forma: 'DINHEIRO', tecla: 'D' },
  { forma: 'PIX', tecla: 'P' },
  { forma: 'CARTAO_DEBITO', tecla: 'B' },
  { forma: 'CARTAO_CREDITO', tecla: 'C' },
  { forma: 'FIADO', tecla: 'F' },
];

export interface PropsPainelPagamento {
  /** Total a pagar, já com o desconto. */
  totalCentavos: number;
  /** Desconto dado na venda (F6), só para mostrar. */
  descontoCentavos?: number;
  contas: { codigo: ContaRecebimento; rotulo: string }[];
  /** null = este perfil/caixa não tem a lista de clientes (fiado indisponível). */
  clientes: ClienteCaixa[] | null;
  aoFechar: () => void;
  /** Grava a venda; erro de regra volta como exceção e aparece no painel. */
  aoConcluir: (pagamentos: PagamentoEnvio[], cliente: ClienteCaixa | null) => Promise<void>;
  /** F4: abre já em Fiado com o cliente escolhido (Enter vazio preenche o total; Enter de novo confirma). */
  clienteFiadoInicial?: ClienteCaixa | null;
}

export function PainelPagamento({ totalCentavos, descontoCentavos = 0, contas, clientes, aoFechar, aoConcluir, clienteFiadoInicial }: PropsPainelPagamento) {
  const [pagamentos, setPagamentos] = useState<PagamentoEnvio[]>([]);
  const [forma, setForma] = useState<FormaPagamento>(clienteFiadoInicial ? 'FIADO' : 'DINHEIRO');
  const [valorTexto, setValorTexto] = useState('');
  const [conta, setConta] = useState<ContaRecebimento | null>(null);
  const [clienteId, setClienteId] = useState(clienteFiadoInicial?.id ?? '');
  const [erro, setErro] = useState<string | null>(null);
  const [gravando, setGravando] = useState(false);
  const refValor = useRef<HTMLInputElement>(null);

  const falta = faltaPagar(totalCentavos, pagamentos);
  const digitado = textoParaCentavos(valorTexto);
  const trocoPrevisto = forma === 'DINHEIRO' && digitado !== null && digitado > falta ? digitado - falta : 0;
  const cliente = clientes?.find((c) => c.id === clienteId) ?? null;
  const usaFiado = forma === 'FIADO' || pagamentos.some((p) => p.forma === 'FIADO');
  /** Fiado precisa da lista de clientes (perfil com permissão e lista já baixada). */
  const fiadoDisponivel = Boolean(clientes && clientes.length > 0);
  const mostraContas = ehCartao(forma) || forma === 'PIX';

  function escolherForma(f: FormaPagamento) {
    if (f === 'FIADO' && !fiadoDisponivel) return setErro('Fiado indisponível neste caixa');
    setForma(f);
    setErro(null);
    if (f === 'DINHEIRO' || f === 'FIADO') setConta(null);
    // Só uma maquininha: já fica escolhida. O foco fica SEMPRE no valor (dígito nunca escolhe maquininha).
    if (ehCartao(f) && !conta && contas.length === 1) setConta(contas[0]!.codigo);
    setTimeout(() => refValor.current?.focus(), 0);
  }

  function escolherConta(c: ContaRecebimento) {
    setConta((atual) => (atual === c && !ehCartao(forma) ? null : c));
    setErro(null);
    setTimeout(() => refValor.current?.focus(), 0);
  }

  async function concluir(lista: PagamentoEnvio[]) {
    if (faltaPagar(totalCentavos, lista) !== 0) return setErro('Ainda falta pagar ' + formatarDinheiro(faltaPagar(totalCentavos, lista)));
    if (lista.some((p) => p.forma === 'FIADO') && !cliente) return setErro('Escolha o cliente do fiado');
    setGravando(true);
    try {
      await aoConcluir(lista, lista.some((p) => p.forma === 'FIADO') ? cliente : null);
    } catch (e) {
      setErro(e instanceof Error ? primeiraMaiuscula(e.message) : 'Não foi possível registrar a venda');
      setGravando(false);
    }
  }

  function aoEnter() {
    const acao = acaoDoEnter(valorTexto, falta);
    if (acao.tipo === 'CONCLUIR') return void concluir(pagamentos);
    if (acao.tipo === 'CODIGO_LIDO') {
      setValorTexto('');
      return setErro('Isso é um código de barras, não um valor. Para incluir mais produtos, volte com Esc.');
    }
    if (acao.tipo === 'PREENCHER') {
      // Enter vazio só preenche o que falta; o operador confere e aperta Enter de novo.
      setValorTexto(acao.texto);
      setErro(null);
      setTimeout(() => refValor.current?.select(), 0);
      return;
    }
    adicionar();
  }

  function adicionar() {
    if (forma === 'FIADO' && !cliente) return setErro('Escolha o cliente do fiado');
    try {
      const p = criarPagamento(falta, {
        forma,
        valorDigitadoCentavos: digitado,
        contaRecebimento: conta,
      });
      const lista = [...pagamentos, p];
      setPagamentos(lista);
      setValorTexto('');
      setErro(null);
      if (faltaPagar(totalCentavos, lista) === 0) void concluir(lista);
    } catch (e) {
      if (e instanceof ErroValorInvalido) setErro(e.message);
      else throw e;
    }
  }

  function aoTeclarValor(e: KeyboardEvent<HTMLInputElement>) {
    const acao = teclaNoCampoValor(e, { fiadoDisponivel, mostraContas });
    if (acao.tipo === 'NADA') return;
    e.preventDefault();
    if (acao.tipo === 'FORMA') escolherForma(acao.forma);
    else if (acao.tipo === 'FIADO_INDISPONIVEL') setErro('Fiado indisponível neste caixa');
    else if (acao.tipo === 'ENTER') aoEnter();
    else if (acao.tipo === 'CONCLUIR') void concluir(pagamentos);
    else if (acao.tipo === 'CONTA') {
      setConta(proximaConta(contas.map((c) => c.codigo), conta, acao.passo, forma === 'PIX'));
      setErro(null);
    }
  }

  /** Teclas 1–n só com o foco nos botões das maquininhas (no campo de valor o dígito é valor). */
  function aoTeclarContas(e: KeyboardEvent<HTMLDivElement>) {
    const n = Number(e.key);
    if (Number.isInteger(n) && n >= 1 && n <= contas.length) {
      e.preventDefault();
      escolherConta(contas[n - 1]!.codigo);
    }
  }

  const troco = trocoDe(pagamentos);
  /** Enquanto digita, "Falta" já desconta o valor digitado (senão fica vermelho com o troco na tela). */
  const faltaMostrada = digitado !== null && digitado > 0 ? Math.max(0, falta - digitado) : falta;
  /** Troco em destaque: o previsto enquanto digita o valor recebido; depois, o já lançado. */
  const trocoMostrado = trocoPrevisto > 0 ? trocoPrevisto : troco;
  const notas = forma === 'DINHEIRO' ? notasSugeridas(falta) : [];

  /** Atalho de nota / valor exato: só preenche o campo (Enter ou o botão principal confirma). */
  function preencher(centavos: number) {
    setValorTexto(centavosParaTexto(centavos));
    setErro(null);
    setTimeout(() => refValor.current?.select(), 0);
  }

  /** Botão principal = mesma regra do Enter (vazio só preenche o que falta; nunca conclui sem querer). */
  const rotuloPrincipal =
    falta === 0
      ? 'Concluir venda (F2)'
      : digitado !== null && digitado > 0
        ? `Lançar ${formatarDinheiro(digitado)} (Enter)`
        : 'Valor exato (Enter)';

  return (
    <Modal
      aberto
      titulo="Pagamento"
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar}>
            Voltar à venda (Esc)
          </Botao>
          <Botao
            tamanho="grande"
            carregando={gravando}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (falta === 0 ? void concluir(pagamentos) : aoEnter())}
          >
            {rotuloPrincipal}
          </Botao>
        </>
      }
    >
      <div className={css.pagamento}>
        <div className={css.pagamentoResumo}>
          <div className={css.resumoValores}>
            <div>
              <span className={css.resumoRotulo}>
                Total
                {descontoCentavos > 0 && <span className={css.resumoDesconto}> · desconto de {formatarDinheiro(descontoCentavos)}</span>}
              </span>
              <strong className="numero">{formatarDinheiro(totalCentavos)}</strong>
            </div>
            <div>
              <span className={css.resumoRotulo}>{digitado !== null && digitado > 0 && falta > 0 ? 'Falta depois deste' : 'Falta'}</span>
              <strong className={`numero ${faltaMostrada > 0 ? 'texto-divida' : 'texto-ok'}`}>{formatarDinheiro(faltaMostrada)}</strong>
            </div>
          </div>
          <div className={`${css.troco} ${trocoMostrado > 0 ? css.trocoAtivo : ''}`} aria-live="polite">
            <span className={css.resumoRotulo}>Troco</span>
            <strong className="numero">{formatarDinheiro(trocoMostrado)}</strong>
          </div>
        </div>

        {pagamentos.length > 0 && (
          <ul className={css.pagamentoLista} aria-label="Pagamentos lançados">
            {pagamentos.map((p, n) => (
              <li key={n}>
                <span>
                  {ROTULO_FORMA[p.forma]}
                  {p.contaRecebimento && <span className="texto-suave"> · {rotuloConta(p.contaRecebimento)}</span>}
                  {p.recebidoCentavos != null && p.recebidoCentavos > p.valorCentavos && (
                    <span className="texto-suave"> · recebeu {formatarDinheiro(p.recebidoCentavos)}</span>
                  )}
                </span>
                <span className="numero">{formatarDinheiro(p.valorCentavos)}</span>
                <button
                  type="button"
                  className={css.botaoX}
                  aria-label={`Tirar pagamento ${ROTULO_FORMA[p.forma]}`}
                  onClick={() => {
                    setPagamentos(pagamentos.filter((_, i) => i !== n));
                    refValor.current?.focus();
                  }}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}

        {falta > 0 && (
          <>
            <div className={css.formas} role="radiogroup" aria-label="Forma de pagamento">
              {FORMAS.map(({ forma: f, tecla }) => (
                <button
                  key={f}
                  type="button"
                  role="radio"
                  aria-checked={forma === f}
                  className={`${css.forma} ${forma === f ? css.formaAtiva : ''}`}
                  onClick={() => escolherForma(f)}
                  disabled={f === 'FIADO' && !fiadoDisponivel}
                  title={f === 'FIADO' && !fiadoDisponivel ? 'Fiado indisponível neste caixa (sem a lista de clientes)' : undefined}
                >
                  <span className={css.formaNome}>{ROTULO_FORMA[f]}</span>
                  <kbd className={css.tecla}>{tecla}</kbd>
                </button>
              ))}
            </div>

            {mostraContas && (
              <fieldset className={css.contas}>
                <legend>
                  {ehCartao(forma) ? 'Maquininha (obrigatório)' : 'Conta do Pix (opcional)'}{' '}
                  <span className="texto-suave">· ↑ ↓ no campo de valor, ou clique</span>
                </legend>
                <div onKeyDown={aoTeclarContas} className={css.contasBotoes}>
                  {contas.map((c, n) => (
                    <button
                      key={c.codigo}
                      type="button"
                      aria-pressed={conta === c.codigo}
                      className={`${css.conta} ${conta === c.codigo ? css.formaAtiva : ''}`}
                      onClick={() => escolherConta(c.codigo)}
                    >
                      <kbd className={css.tecla}>{n + 1}</kbd>
                      {c.rotulo}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}

            {forma === 'FIADO' && clientes && (
              <label className={css.clienteFiado}>
                <span className="campo__rotulo">Cliente do fiado</span>
                <select className="campo__entrada" value={clienteId} onChange={(e) => setClienteId(e.target.value)}>
                  <option value="">Escolha o cliente</option>
                  {clientes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome}
                      {c.tipo === 'ATACADO' ? ' (atacado)' : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className={css.valorPagamento}>
              <span className="campo__rotulo">{forma === 'DINHEIRO' ? 'Valor recebido (R$)' : `Valor em ${ROTULO_FORMA[forma]} (R$)`}</span>
              <input
                ref={refValor}
                className={`${css.valorEntrada} numero`}
                inputMode="decimal"
                autoComplete="off"
                value={valorTexto}
                placeholder={centavosParaTexto(falta)}
                onChange={(e) => {
                  setValorTexto(e.target.value);
                  setErro(null);
                }}
                onKeyDown={aoTeclarValor}
                aria-describedby="dica-pagamento"
                data-autofoco
              />
            </label>

            <div className={css.notas} aria-label="Valores rápidos">
              <button type="button" className={css.nota} onMouseDown={(e) => e.preventDefault()} onClick={() => preencher(falta)}>
                Valor exato
              </button>
              {notas.map((n) => (
                <button key={n} type="button" className={css.nota} onMouseDown={(e) => e.preventDefault()} onClick={() => preencher(n)}>
                  {formatarDinheiro(n)}
                </button>
              ))}
            </div>

            <p id="dica-pagamento" className={css.dicaPagamento}>
              Enter com o campo vazio preenche {formatarDinheiro(falta)}; Enter de novo confirma. Valor menor divide com outra forma.
              {mostraContas ? ' ↑ ↓ trocam a maquininha.' : ''}
            </p>
          </>
        )}
        {usaFiado && cliente && (
          <p>
            Fiado para <strong>{cliente.nome}</strong>
          </p>
        )}
        {erro && (
          <p className="campo__mensagem-erro" role="alert">
            {erro}
          </p>
        )}
      </div>
    </Modal>
  );
}

function primeiraMaiuscula(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}
