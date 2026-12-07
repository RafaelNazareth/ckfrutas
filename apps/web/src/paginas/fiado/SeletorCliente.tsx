import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Cliente } from '../../api/tipos.ts';
import { Aviso, Botao, Campo, Carregando } from '../../componentes/index.ts';
import { formatarDinheiro, iniciais } from '../../formatos.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { filtrarClientes } from './logica.ts';
import css from './fiado.module.css';

const MAX_OPCOES = 8;

export interface PropsSeletorCliente {
  escolhido: Cliente | null;
  aoEscolher: (c: Cliente | null) => void;
  /**
   * Pré-seleciona pelo id (ex.: `?cliente=<id>`), quando a lista chegar — uma vez só e só se ainda não houver
   * escolhido. A página deve limpar o `?cliente=` da URL depois do primeiro uso (senão "Lançar outra", que remonta
   * o seletor, traria o mesmo cliente de volta).
   */
  idInicial?: string | null;
  /** Saldo de cada cliente (centavos) para mostrar ao lado do nome. */
  saldos?: ReadonlyMap<string, number>;
  erro?: string | null;
  /** Foco no campo de busca ao abrir (fluxo rápido do balcão). */
  focar?: boolean;
}

/**
 * Busca rápida de cliente: digita parte do nome, Enter escolhe o primeiro. Atacado aparece primeiro.
 * Setas ↑/↓ mudam a opção marcada.
 */
export function SeletorCliente({ escolhido, aoEscolher, idInicial, saldos, erro, focar }: PropsSeletorCliente) {
  const { dados: clientes, erro: erroLista, carregando, recarregar } = useConsulta<Cliente[]>('/api/clientes?comDivida=true'); // inclui inativos que ainda devem
  const [busca, setBusca] = useState('');
  const [marcado, setMarcado] = useState(0);
  const idLista = useId();
  const usouInicial = useRef(false);

  // ?cliente=<id>: escolhe assim que a lista carregar (uma vez só).
  useEffect(() => {
    if (usouInicial.current || !idInicial || !clientes) return;
    usouInicial.current = true;
    if (escolhido) return; // já há cliente (ex.: "Outra para Fulano"): não troca.
    const c = clientes.find((x) => x.id === idInicial);
    if (c) aoEscolher(c);
  }, [clientes, idInicial, aoEscolher, escolhido]);

  const opcoes = useMemo(() => filtrarClientes(clientes ?? [], busca).slice(0, MAX_OPCOES), [clientes, busca]);
  const temLista = !!clientes && opcoes.length > 0;

  if (escolhido) {
    return (
      <div className="campo">
        <span className="campo__rotulo">Cliente</span>
        <div className={css.seletorEscolhido}>
          <div className={css.seletorNome}>
            <Iniciais nome={escolhido.nome} />
            {escolhido.nome}
            <TagTipo tipo={escolhido.tipo} />
          </div>
          <Botao
            variante="secundario"
            onClick={() => {
              aoEscolher(null);
              setBusca('');
              setMarcado(0);
            }}
          >
            Trocar cliente
          </Botao>
        </div>
      </div>
    );
  }

  if (carregando && !clientes) return <Carregando texto="Buscando clientes…" />;
  if (erroLista)
    return (
      <Aviso tipo="erro" acao={<Botao variante="secundario" onClick={recarregar}>Tentar de novo</Botao>}>
        {erroLista}
      </Aviso>
    );

  return (
    <div>
      <Campo
        autoFocus={focar}
        rotulo="Cliente"
        placeholder="Digite parte do nome"
        value={busca}
        autoComplete="off"
        erro={erro}
        dica="Enter escolhe o primeiro da lista."
        role="combobox"
        aria-expanded={temLista}
        aria-controls={temLista ? idLista : undefined}
        aria-activedescendant={temLista && opcoes[marcado] ? `${idLista}-op-${marcado}` : undefined}
        aria-autocomplete="list"
        onChange={(e) => {
          setBusca(e.target.value);
          setMarcado(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setMarcado((m) => Math.min(m + 1, opcoes.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setMarcado((m) => Math.max(m - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            const c = opcoes[marcado];
            if (c) aoEscolher(c);
          }
        }}
      />
      {clientes && clientes.length === 0 ? (
        <p className="texto-suave">Nenhum cliente cadastrado ainda. Cadastre em Clientes.</p>
      ) : opcoes.length === 0 ? (
        <p className="texto-suave">Nenhum cliente com “{busca}”.</p>
      ) : (
        <ul className={css.seletorLista} id={idLista} role="listbox" aria-label="Clientes encontrados">
          {opcoes.map((c, i) => {
            const saldo = saldos?.get(c.id) ?? 0;
            return (
              <li key={c.id} id={`${idLista}-op-${i}`} role="option" aria-selected={i === marcado}>
                <button
                  type="button"
                  tabIndex={-1}
                  className={`${css.seletorOpcao}${i === marcado ? ` ${css.seletorOpcaoFoco}` : ''}`}
                  onClick={() => aoEscolher(c)}
                >
                  <span className={css.nomeCliente}>
                    {c.nome}
                    <TagTipo tipo={c.tipo} />
                  </span>
                  {saldo > 0 && <span className="texto-divida numero">{formatarDinheiro(saldo)}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function TagTipo({ tipo, inativo }: { tipo: 'ATACADO' | 'VAREJO' | string; inativo?: boolean }) {
  return (
    <>
      <span className={`selo ${tipo === 'ATACADO' ? 'selo--uva' : ''} ${css.tag}`}>{tipo === 'ATACADO' ? 'Atacado' : 'Varejo'}</span>
      {inativo && <span className={`selo selo--perigo ${css.tag}`}>Inativo</span>}
    </>
  );
}

/** Círculo com as iniciais do cliente (mesmo desenho do painel inicial). */
export function Iniciais({ nome }: { nome: string }) {
  return (
    <span className={css.avatar} aria-hidden="true">
      {iniciais(nome)}
    </span>
  );
}
