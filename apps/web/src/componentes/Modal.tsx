import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icone } from './Icone.tsx';

export interface PropsModal {
  aberto: boolean;
  titulo: string;
  aoFechar: () => void;
  children: ReactNode;
  /** Botões no rodapé (ex.: Cancelar / Confirmar). */
  rodape?: ReactNode;
}

/** Campos que recebem o foco quando ninguém pediu (`data-autofoco` / `autoFocus`). */
const CAMPOS = 'input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled)';

/**
 * Janela por cima da tela (usa <dialog> nativo: Esc fecha, foco preso dentro).
 *   <Modal aberto={aberto} titulo="Estornar pagamento?" aoFechar={() => setAberto(false)} rodape={<Botao …/>}>…</Modal>
 *
 * Foco ao abrir: o elemento com `data-autofoco` (ou `autoFocus` do React); sem nenhum, o primeiro campo do corpo;
 * sem campo, o botão Fechar. O conteúdo só é montado depois do showModal(), senão o autoFocus do React
 * acontece com a janela ainda fechada e o navegador joga o foco no X.
 */
export function Modal({ aberto, titulo, aoFechar, children, rodape }: PropsModal) {
  const ref = useRef<HTMLDialogElement>(null);
  const idTitulo = useId();
  const [visivel, setVisivel] = useState(false);
  /** O botão do mouse desceu no fundo? (arrastar seleção de texto para fora não fecha) */
  const desceuNoFundo = useRef(false);

  useLayoutEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (aberto && !d.open) d.showModal();
    if (!aberto && d.open) d.close();
    setVisivel(aberto);
  }, [aberto]);

  useEffect(() => {
    const d = ref.current;
    if (!visivel || !d) return;
    const marcado = d.querySelector<HTMLElement>('[data-autofoco]');
    if (marcado) return marcado.focus();
    const atual = document.activeElement;
    // autoFocus do React já colocou o foco em algo do conteúdo: respeita.
    if (atual && atual !== d && d.contains(atual) && !atual.classList.contains('modal__fechar')) return;
    d.querySelector<HTMLElement>(`.modal__corpo :is(${CAMPOS})`)?.focus();
  }, [visivel]);

  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby={idTitulo}
      onCancel={(e) => {
        e.preventDefault();
        aoFechar();
      }}
      onMouseDown={(e) => {
        desceuNoFundo.current = e.target === ref.current;
      }}
      onClick={(e) => {
        // Clique fora do conteúdo: só fecha se o botão desceu e subiu no fundo.
        if (e.target === ref.current && desceuNoFundo.current) aoFechar();
        desceuNoFundo.current = false;
      }}
    >
      {aberto && visivel && (
        <div className="modal__conteudo">
          <header className="modal__cabecalho">
            <h2 id={idTitulo}>{titulo}</h2>
            <button type="button" className="modal__fechar" onClick={aoFechar} aria-label="Fechar">
              <Icone nome="fechar" />
            </button>
          </header>
          <div className="modal__corpo">{children}</div>
          {rodape && <footer className="modal__rodape">{rodape}</footer>}
        </div>
      )}
    </dialog>
  );
}
