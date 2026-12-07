import { useState, type FormEvent } from 'react';
import { Botao, CampoDinheiro, Modal } from '../../componentes/index.ts';
import type { SessaoCaixa } from './movimentosCaixa.ts';
import { gerarUuid } from './uuid.ts';
import css from './MovimentosCaixa.module.css';

export interface PropsJanelaAbrirCaixa {
  /** `useSessaoCaixa().abrir` */
  abrir: (fundoCentavos: number, id?: string) => Promise<SessaoCaixa>;
  /** Fechou sem abrir o caixa (botão Cancelar, X ou Esc). */
  aoFechar: () => void;
  /** Caixa aberto com sucesso. */
  aoAbrir: (sessao: SessaoCaixa) => void;
}

/**
 * Abertura do caixa com o fundo de troco (pode ser R$ 0,00). Enter confirma, Esc fecha.
 * PROVISÓRIO (doc 19 item 4): abrir não é obrigatório para vender.
 */
export function JanelaAbrirCaixa({ abrir, aoFechar, aoAbrir }: PropsJanelaAbrirCaixa) {
  const [fundo, setFundo] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  // Mesmo id em todas as tentativas desta janela: se a resposta se perder, tentar de novo não abre duas vezes.
  const [id] = useState(gerarUuid);

  async function confirmar(e: FormEvent) {
    e.preventDefault();
    if (enviando) return;
    if (fundo === null) {
      setErro('Digite o fundo de troco. Se não tiver, digite 0.');
      return;
    }
    setEnviando(true);
    setErro(null);
    try {
      aoAbrir(await abrir(fundo, id));
    } catch (err) {
      setErro(err instanceof Error ? err.message : String(err));
      setEnviando(false);
    }
  }

  return (
    <Modal
      aberto
      titulo="Abrir caixa"
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar}>
            Cancelar (Esc)
          </Botao>
          <Botao type="submit" form="form-abrir-caixa" carregando={enviando}>
            Abrir caixa (Enter)
          </Botao>
        </>
      }
    >
      <form id="form-abrir-caixa" className={css.formulario} onSubmit={confirmar} noValidate>
        <p className={css.texto}>Conte o dinheiro que fica na gaveta para dar troco.</p>
        <CampoDinheiro
          rotulo="Fundo de troco"
          valor={fundo}
          aoMudar={(v) => {
            setFundo(v);
            setErro(null);
          }}
          erro={erro}
          dica="Sem troco na gaveta? Digite 0."
          data-autofoco
        />
      </form>
    </Modal>
  );
}
