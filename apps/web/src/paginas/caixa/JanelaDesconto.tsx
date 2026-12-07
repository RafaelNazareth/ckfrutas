import { useState, type FormEvent } from 'react';
import { ErroValorInvalido } from '@frutas/dominio';
import { Botao, Modal } from '../../componentes/index.ts';
import { centavosParaTexto, formatarDinheiro } from '../../formatos.ts';
import { descontoDigitado } from './carrinho.ts';
import css from './Caixa.module.css';

export interface PropsJanelaDesconto {
  subtotalCentavos: number;
  descontoAtualCentavos: number;
  aoFechar: () => void;
  aoConfirmar: (descontoCentavos: number) => void;
}

const ATALHOS = ['5%', '10%'];

/**
 * F6: desconto na venda toda, em reais ou em %. Só aparece para quem tem a permissão venda.desconto
 * (hoje só ADMIN; PROVISÓRIO, Q-020). Zero ou vazio tira o desconto.
 */
export function JanelaDesconto({ subtotalCentavos, descontoAtualCentavos, aoFechar, aoConfirmar }: PropsJanelaDesconto) {
  const [texto, setTexto] = useState(descontoAtualCentavos > 0 ? centavosParaTexto(descontoAtualCentavos) : '');
  let desconto: number | null = null;
  let erro: string | null = null;
  try {
    desconto = descontoDigitado(texto, subtotalCentavos);
  } catch (e) {
    if (!(e instanceof ErroValorInvalido)) throw e;
    erro = e.message.charAt(0).toUpperCase() + e.message.slice(1);
  }
  const [mostrarErro, setMostrarErro] = useState(false);

  function confirmar(e?: FormEvent) {
    e?.preventDefault();
    if (desconto === null) return setMostrarErro(true);
    aoConfirmar(desconto);
  }

  return (
    <Modal
      aberto
      titulo="Desconto na venda"
      aoFechar={aoFechar}
      rodape={
        <>
          {descontoAtualCentavos > 0 && (
            <Botao variante="discreto" onClick={() => aoConfirmar(0)}>
              Tirar desconto
            </Botao>
          )}
          <Botao variante="secundario" onClick={aoFechar}>
            Voltar (Esc)
          </Botao>
          <Botao onClick={() => confirmar()}>Aplicar (Enter)</Botao>
        </>
      }
    >
      <form className={css.janelaPequena} onSubmit={confirmar} noValidate>
        <label className={css.janelaCampo}>
          <span className="campo__rotulo">Desconto em reais (2,50) ou em porcentagem (10%)</span>
          <input
            className={`${css.valorEntrada} numero`}
            inputMode="decimal"
            autoComplete="off"
            value={texto}
            placeholder="0,00"
            onChange={(e) => {
              setTexto(e.target.value);
              setMostrarErro(false);
            }}
            data-autofoco
          />
        </label>
        <div className={css.notas}>
          {ATALHOS.map((a) => (
            <button key={a} type="button" className={css.nota} onMouseDown={(e) => e.preventDefault()} onClick={() => setTexto(a)}>
              {a}
            </button>
          ))}
        </div>
        <dl className={css.janelaContas}>
          <div>
            <dt>Subtotal</dt>
            <dd className="numero">{formatarDinheiro(subtotalCentavos)}</dd>
          </div>
          <div>
            <dt>Desconto</dt>
            <dd className="numero">{desconto ? `- ${formatarDinheiro(desconto)}` : '—'}</dd>
          </div>
          <div className={css.janelaContasTotal}>
            <dt>Total a pagar</dt>
            <dd className="numero">{formatarDinheiro(subtotalCentavos - (desconto ?? 0))}</dd>
          </div>
        </dl>
        {erro && (mostrarErro || texto.length > 0) && (
          <p className="campo__mensagem-erro" role="alert">
            {erro}
          </p>
        )}
      </form>
    </Modal>
  );
}
