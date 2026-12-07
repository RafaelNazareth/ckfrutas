import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { Botao, Modal } from '../../componentes/index.ts';
import { iniciais } from '../../formatos.ts';
import { buscarClientesFiado } from './clienteFiado.ts';
import type { ClienteCaixa } from './tipos.ts';
import css from './Caixa.module.css';

export interface PropsJanelaClienteFiado {
  clientes: readonly ClienteCaixa[];
  aoEscolher: (c: ClienteCaixa) => void;
  aoFechar: () => void;
}

/** F4: busca o cliente pelo nome (↑ ↓ marcam, Enter escolhe) e segue para o pagamento em Fiado. */
export function JanelaClienteFiado({ clientes, aoEscolher, aoFechar }: PropsJanelaClienteFiado) {
  const [termo, setTermo] = useState('');
  const [marcado, setMarcado] = useState(0);
  const idLista = useId();
  const opcoes = useMemo(() => buscarClientesFiado(clientes, termo), [clientes, termo]);
  const atual = opcoes[Math.min(marcado, opcoes.length - 1)];

  function aoTeclar(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!opcoes.length) return;
      const passo = e.key === 'ArrowDown' ? 1 : -1;
      setMarcado((m) => (Math.min(m, opcoes.length - 1) + passo + opcoes.length) % opcoes.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (atual) aoEscolher(atual);
    }
  }

  return (
    <Modal
      aberto
      titulo="Venda no fiado: qual cliente?"
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar}>
            Voltar à venda (Esc)
          </Botao>
          <Botao tamanho="grande" disabled={!atual} onClick={() => atual && aoEscolher(atual)}>
            Continuar no fiado (Enter)
          </Botao>
        </>
      }
    >
      <div className={css.janelaFiado}>
        <input
          className={css.janelaFiadoBusca}
          placeholder="Digite o nome do cliente"
          aria-label="Buscar cliente"
          role="combobox"
          aria-expanded={opcoes.length > 0}
          aria-controls={opcoes.length > 0 ? idLista : undefined}
          aria-activedescendant={atual ? `${idLista}-${atual.id}` : undefined}
          autoComplete="off"
          value={termo}
          onChange={(e) => {
            setTermo(e.target.value);
            setMarcado(0);
          }}
          onKeyDown={aoTeclar}
          data-autofoco
        />
        {opcoes.length > 0 ? (
          <ul id={idLista} role="listbox" className={css.janelaFiadoLista} aria-label="Clientes">
            {opcoes.map((c) => (
              <li
                key={c.id}
                id={`${idLista}-${c.id}`}
                role="option"
                aria-selected={c === atual}
                className={`${css.janelaFiadoOpcao} ${c === atual ? css.janelaFiadoMarcada : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => aoEscolher(c)}
              >
                <span className={css.janelaFiadoAvatar} aria-hidden="true">
                  {iniciais(c.nome)}
                </span>
                <span className={css.janelaFiadoNome}>{c.nome}</span>
                {c.tipo === 'ATACADO' && <span className="selo selo--uva">Atacado</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="texto-suave">Nenhum cliente com “{termo}”. O cadastro de clientes fica na retaguarda.</p>
        )}
      </div>
    </Modal>
  );
}
