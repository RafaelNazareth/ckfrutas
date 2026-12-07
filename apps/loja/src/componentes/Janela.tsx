import { useEffect, useRef, type ReactNode } from 'react';

/**
 * <dialog> nativo (foco preso, Esc fecha, leitor de tela entende como janela).
 * `lado`: gaveta à direita (carrinho); `centro`: janela do produto (vira folha de baixo no celular).
 */
export function Janela({
  aberta,
  aoFechar,
  rotulo,
  lado = 'centro',
  children,
}: {
  aberta: boolean;
  aoFechar: () => void;
  rotulo: string;
  lado?: 'centro' | 'direita';
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (aberta && !d.open) {
      d.showModal();
      document.documentElement.classList.add('sem-rolagem');
    } else if (!aberta && d.open) {
      d.close();
    }
    if (!aberta) document.documentElement.classList.remove('sem-rolagem');
  }, [aberta]);

  useEffect(() => () => document.documentElement.classList.remove('sem-rolagem'), []);

  return (
    <dialog
      ref={ref}
      className={`janela janela--${lado}`}
      aria-label={rotulo}
      onClose={aoFechar}
      onCancel={(e) => {
        e.preventDefault();
        aoFechar();
      }}
      onClick={(e) => {
        // clique no fundo escurecido (fora da caixa) fecha
        if (e.target === e.currentTarget) aoFechar();
      }}
    >
      {aberta && <div className="janela__caixa">{children}</div>}
    </dialog>
  );
}
