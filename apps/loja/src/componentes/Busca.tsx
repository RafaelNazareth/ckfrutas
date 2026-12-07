import { useEffect, useId, useMemo, useState, type Ref } from 'react';
import { useLoja } from '../estado.tsx';
import { dinheiro, porUnidade } from '../formatos.ts';
import { sugestoes } from '../logica/busca.ts';
import { irPara, useRota } from '../rota.ts';
import { Foto } from './Foto.tsx';
import { IconeBusca, IconeFechar } from './Icones.tsx';

/**
 * Busca do topo com sugestões enquanto digita (padrão combobox: setas escolhem, Enter abre, Esc fecha).
 * Enter sem sugestão marcada leva à página de resultados (#/busca/<termo>).
 */
export function Busca({ ref }: { ref?: Ref<HTMLInputElement> }) {
  const { catalogo, termo, buscar, abrirProduto } = useLoja();
  const rota = useRota();
  const [aberta, setAberta] = useState(false);
  const [ativa, setAtiva] = useState(-1);
  const id = useId();

  // Na página de resultados, a caixa mostra o termo buscado.
  const termoDaRota = rota.nome === 'busca' ? rota.termo : null;
  useEffect(() => {
    buscar(termoDaRota ?? '');
  }, [termoDaRota, rota.nome, buscar]);

  const lista = useMemo(() => (catalogo ? sugestoes(catalogo.produtos, termo, 6) : []), [catalogo, termo]);
  const mostrar = aberta && termo.trim().length > 0;
  const total = lista.length + 1; // + "ver todos os resultados"

  function irParaResultados() {
    const t = termo.trim();
    if (!t) return;
    setAberta(false);
    irPara(`/busca/${encodeURIComponent(t)}`);
  }

  function escolher(i: number) {
    const p = lista[i];
    if (p) {
      setAberta(false);
      abrirProduto(p);
    } else irParaResultados();
  }

  return (
    <form
      className="busca"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        if (mostrar && ativa >= 0) escolher(ativa);
        else irParaResultados();
      }}
    >
      <label htmlFor={`${id}-campo`} className="visualmente-oculto">
        Buscar produto
      </label>
      <input
        ref={ref}
        id={`${id}-campo`}
        type="search"
        placeholder="Buscar banana, tomate, ovos…"
        autoComplete="off"
        enterKeyHint="search"
        role="combobox"
        aria-expanded={mostrar}
        aria-controls={`${id}-lista`}
        aria-autocomplete="list"
        aria-activedescendant={mostrar && ativa >= 0 ? `${id}-op-${ativa}` : undefined}
        value={termo}
        onChange={(e) => {
          buscar(e.target.value);
          setAberta(true);
          setAtiva(-1);
        }}
        onFocus={() => setAberta(true)}
        onBlur={() => setTimeout(() => setAberta(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setAberta(true);
            setAtiva((a) => (a + 1) % total);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setAtiva((a) => (a <= 0 ? total - 1 : a - 1));
          } else if (e.key === 'Escape') {
            setAberta(false);
          }
        }}
      />
      {termo && (
        <button type="button" className="busca__limpar" onClick={() => buscar('')} aria-label="Limpar busca">
          <IconeFechar tamanho={18} />
        </button>
      )}
      <button type="submit" className="busca__botao" aria-label="Buscar">
        <IconeBusca tamanho={20} />
        <span>Buscar</span>
      </button>

      <ul className="sugestoes" id={`${id}-lista`} role="listbox" aria-label="Sugestões" hidden={!mostrar}>
        {lista.length === 0 && (
          <li className="sugestoes__vazio" role="presentation">
            Nenhum produto com “{termo.trim()}”.
          </li>
        )}
        {lista.map((p, i) => (
          <li
            key={p.id}
            id={`${id}-op-${i}`}
            role="option"
            aria-selected={ativa === i}
            className={`sugestao ${p.situacao === 'ESGOTADO' ? 'sugestao--esgotada' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => escolher(i)}
            onMouseEnter={() => setAtiva(i)}
          >
            <span className="sugestao__foto">
              <Foto nome={p.nome} url={p.fotoUrl} />
            </span>
            <span className="sugestao__nome">
              {p.nome}
              <small>{p.situacao === 'ESGOTADO' ? 'Esgotado no momento' : p.categoria}</small>
            </span>
            <span className="sugestao__preco">
              {dinheiro(p.precoCentavos)}
              <small>{porUnidade(p.unidade)}</small>
            </span>
          </li>
        ))}
        <li
          id={`${id}-op-${lista.length}`}
          role="option"
          aria-selected={ativa === lista.length}
          className="sugestoes__todos"
          onMouseDown={(e) => e.preventDefault()}
          onClick={irParaResultados}
          onMouseEnter={() => setAtiva(lista.length)}
        >
          Ver todos os resultados para “{termo.trim()}”
        </li>
      </ul>
    </form>
  );
}
