import { useState, type FormEvent } from 'react';
import { ErroValorInvalido, type Unidade } from '@frutas/dominio';
import { Botao, FotoProduto, Modal } from '../../componentes/index.ts';
import { formatarDinheiro, milesimosParaTexto, textoParaMilesimos } from '../../formatos.ts';
import { subtotalItem, type ItemCarrinho } from './carrinho.ts';
import { quantidadeComUnidade } from './fechamento.ts';
import { pareceCodigoDeBarras } from './leitor.ts';
import { precoPorUnidade } from './teclasRapidas.ts';
import css from './Caixa.module.css';

export interface PropsJanelaQuantidade {
  item: ItemCarrinho;
  aoFechar: () => void;
  /** Lança ErroValorInvalido se a quantidade não serve; a mensagem aparece na janela. */
  aoConfirmar: (quantidadeMilesimos: number) => void;
}

/** F5: corrige a quantidade (ou o peso) do item escolhido, sem tirar e passar de novo. */
export function JanelaQuantidade({ item, aoFechar, aoConfirmar }: PropsJanelaQuantidade) {
  const unidade = item.produto.unidade as Unidade;
  const porPeso = item.produto.fracionavel;
  const [texto, setTexto] = useState(milesimosParaTexto(item.quantidadeMilesimos, unidade));
  const [erro, setErro] = useState<string | null>(null);
  const q = textoParaMilesimos(texto, unidade);
  const previa = q !== null && q > 0 ? subtotalItem({ ...item, quantidadeMilesimos: q }) : null;

  function confirmar(e?: FormEvent) {
    e?.preventDefault();
    if (pareceCodigoDeBarras(texto)) {
      setTexto('');
      return setErro('Isso é um código de barras, não uma quantidade. Digite a quantidade.');
    }
    if (q === null || q <= 0) return setErro(porPeso ? 'Digite o peso em kg, ex.: 1,350' : 'Digite um número inteiro, ex.: 3');
    try {
      aoConfirmar(q);
    } catch (x) {
      if (x instanceof ErroValorInvalido) setErro(x.message.charAt(0).toUpperCase() + x.message.slice(1));
      else throw x;
    }
  }

  return (
    <Modal
      aberto
      titulo={porPeso ? 'Corrigir o peso' : 'Mudar a quantidade'}
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar}>
            Voltar (Esc)
          </Botao>
          <Botao onClick={() => confirmar()}>Confirmar (Enter)</Botao>
        </>
      }
    >
      <form className={css.janelaPequena} onSubmit={confirmar} noValidate>
        <div className={css.janelaProduto}>
          <FotoProduto nome={item.produto.nome} fotoUrl={item.produto.fotoUrl} tamanho="m" />
          <span>
            <strong>{item.produto.nome}</strong>
            <span className="texto-suave numero">
              Agora: {quantidadeComUnidade(item.quantidadeMilesimos, item.produto.unidade)} × {precoPorUnidade(item.produto)}
            </span>
          </span>
        </div>
        <label className={css.janelaCampo}>
          <span className="campo__rotulo">{porPeso ? 'Peso (kg)' : `Quantidade (${item.produto.unidade.toLowerCase()})`}</span>
          <input
            className={`${css.valorEntrada} numero`}
            inputMode={porPeso ? 'decimal' : 'numeric'}
            autoComplete="off"
            value={texto}
            onChange={(e) => {
              setTexto(e.target.value);
              setErro(null);
            }}
            onFocus={(e) => e.currentTarget.select()}
            data-autofoco
          />
        </label>
        <p className={css.janelaPrevia} aria-live="polite">
          Novo valor do item: <strong className="numero">{previa !== null ? formatarDinheiro(previa) : '—'}</strong>
        </p>
        {erro && (
          <p className="campo__mensagem-erro" role="alert">
            {erro}
          </p>
        )}
      </form>
    </Modal>
  );
}
