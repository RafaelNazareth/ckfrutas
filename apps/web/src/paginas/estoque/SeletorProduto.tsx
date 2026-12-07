import { useId, useState, type KeyboardEvent } from 'react';
import { Botao, FotoProduto, MolduraCampo } from '../../componentes/index.ts';
import { formatarQuantidade } from '../../formatos.ts';
import { filtrarProdutos, type ProdutoResumo } from './logica.ts';
import css from './Estoque.module.css';

interface Props {
  rotulo: string;
  produtos: readonly ProdutoResumo[];
  valor: ProdutoResumo | null;
  aoMudar: (p: ProdutoResumo | null) => void;
  erro?: string | null;
  autoFocus?: boolean;
}

/**
 * Escolher produto digitando o nome ou o código do livrinho. Setas + Enter escolhem; no celular, toque na opção.
 * Depois de escolhido mostra o nome com "Trocar".
 */
export function SeletorProduto({ rotulo, produtos, valor, aoMudar, erro, autoFocus }: Props) {
  const id = useId();
  const [busca, setBusca] = useState('');
  const [ativo, setAtivo] = useState(0);
  const sugestoes = busca.trim() ? filtrarProdutos(produtos, busca, 8) : [];

  if (valor) {
    return (
      <div className="campo">
        <span className="campo__rotulo">{rotulo}</span>
        <div className={css.escolhido}>
          <span className={css.produtoCelula}>
            <FotoProduto nome={valor.nome} fotoUrl={valor.fotoUrl} />
            <span>
              <span className={css.escolhidoNome}>{valor.nome}</span>{' '}
              <span className={css.codigo}>· cód. {valor.codigoCurto}</span>
            </span>
          </span>
          <Botao variante="discreto" onClick={() => aoMudar(null)} aria-label={`Trocar ${valor.nome}`}>
            Trocar
          </Botao>
        </div>
      </div>
    );
  }

  function escolher(p: ProdutoResumo) {
    setBusca('');
    setAtivo(0);
    aoMudar(p);
  }

  function teclas(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setAtivo((a) => Math.min(a + 1, sugestoes.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setAtivo((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault(); // não envia o formulário
      const p = sugestoes[ativo];
      if (p) escolher(p);
    } else if (e.key === 'Escape' && busca) {
      e.preventDefault();
      e.stopPropagation();
      setBusca('');
    }
  }

  const idLista = `${id}-lista`;
  return (
    <div className={css.seletor}>
      <MolduraCampo id={id} rotulo={rotulo} erro={erro} dica="Nome ou código do livrinho">
        <input
          id={id}
          className="campo__entrada"
          type="search"
          autoComplete="off"
          enterKeyHint="search"
          placeholder="Ex.: morango ou 12"
          autoFocus={autoFocus}
          value={busca}
          role="combobox"
          aria-expanded={sugestoes.length > 0}
          aria-controls={idLista}
          aria-activedescendant={sugestoes[ativo] ? `${id}-op-${ativo}` : undefined}
          aria-invalid={erro ? true : undefined}
          onChange={(e) => {
            setBusca(e.target.value);
            setAtivo(0);
          }}
          onKeyDown={teclas}
        />
      </MolduraCampo>
      {busca.trim() && (
        <ul className={css.sugestoes} id={idLista} role="listbox" aria-label="Produtos encontrados">
          {sugestoes.length === 0 && <li className={css.semSugestao}>Nenhum produto com “{busca.trim()}”.</li>}
          {sugestoes.map((p, i) => (
            <li key={p.id} role="option" id={`${id}-op-${i}`} aria-selected={i === ativo}>
              <button
                type="button"
                tabIndex={-1}
                className={`${css.sugestao} ${i === ativo ? css.sugestaoAtiva : ''}`}
                onMouseDown={(e) => e.preventDefault()} // não tira o foco do campo antes do clique
                onClick={() => escolher(p)}
              >
                <span className={css.produtoCelula}>
                  <FotoProduto nome={p.nome} fotoUrl={p.fotoUrl} />
                  <span>
                    <strong>{p.nome}</strong> <span className={css.codigo}>· {p.codigoCurto}</span>
                  </span>
                </span>
                <span className="texto-suave numero">{formatarQuantidade(p.saldoMilesimos, p.unidade)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
