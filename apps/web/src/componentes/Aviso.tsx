import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icone } from './Icone.tsx';

export type TipoAviso = 'erro' | 'sucesso' | 'info';

/** Aviso fixo dentro da página (ex.: erro ao carregar, alerta de permissão). */
export function Aviso({ tipo = 'info', children, acao }: { tipo?: TipoAviso; children: ReactNode; acao?: ReactNode }) {
  return (
    <div className={`aviso aviso--${tipo}`} role={tipo === 'erro' ? 'alert' : 'status'}>
      <Icone nome={tipo === 'sucesso' ? 'certo' : 'alerta'} />
      <div className="aviso__texto">{children}</div>
      {acao && <div className="aviso__acao">{acao}</div>}
    </div>
  );
}

// ---------- Toast: aviso rápido que some sozinho ----------

interface Toast {
  id: number;
  tipo: TipoAviso;
  texto: string;
}

interface Avisos {
  sucesso(texto: string): void;
  erro(texto: string): void;
  info(texto: string): void;
}

const ContextoAvisos = createContext<Avisos | null>(null);

export function ProvedorAvisos({ children }: { children: ReactNode }) {
  const [lista, setLista] = useState<Toast[]>([]);
  const proximo = useRef(1);

  const remover = useCallback((id: number) => setLista((l) => l.filter((t) => t.id !== id)), []);

  const mostrar = useCallback(
    (tipo: TipoAviso, texto: string) => {
      const id = proximo.current++;
      setLista((l) => [...l.slice(-2), { id, tipo, texto }]);
      setTimeout(() => remover(id), tipo === 'erro' ? 8000 : 4000);
    },
    [remover],
  );

  const valor = useMemo<Avisos>(
    () => ({
      sucesso: (t) => mostrar('sucesso', t),
      erro: (t) => mostrar('erro', t),
      info: (t) => mostrar('info', t),
    }),
    [mostrar],
  );

  return (
    <ContextoAvisos.Provider value={valor}>
      {children}
      <div className="toasts" aria-live="polite">
        {lista.map((t) => (
          <div key={t.id} className={`toast aviso--${t.tipo}`} role={t.tipo === 'erro' ? 'alert' : 'status'}>
            <Icone nome={t.tipo === 'sucesso' ? 'certo' : 'alerta'} />
            <span className="aviso__texto">{t.texto}</span>
            <button type="button" className="toast__fechar" onClick={() => remover(t.id)} aria-label="Fechar aviso">
              <Icone nome="fechar" tamanho={20} />
            </button>
          </div>
        ))}
      </div>
    </ContextoAvisos.Provider>
  );
}

/**
 * Avisos rápidos (toast):
 *   const avisos = useAvisos();
 *   avisos.sucesso('Entrega lançada');
 *   avisos.erro(mensagemDeErro(e));
 */
export function useAvisos(): Avisos {
  const a = useContext(ContextoAvisos);
  if (!a) throw new Error('useAvisos precisa estar dentro de <ProvedorAvisos>'); // erro de programação
  return a;
}
