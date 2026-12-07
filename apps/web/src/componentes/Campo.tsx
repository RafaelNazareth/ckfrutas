import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';

interface PropsMoldura {
  rotulo: string;
  erro?: string | null;
  /** Texto curto de ajuda abaixo do campo. */
  dica?: ReactNode;
  /** Algo antes do texto, ex.: "R$". */
  prefixo?: ReactNode;
  /** Algo depois do texto, ex.: "kg". */
  sufixo?: ReactNode;
}

/** Moldura comum: rótulo em cima, campo, dica e erro embaixo. Use para montar campos especiais. */
export function MolduraCampo({
  id,
  rotulo,
  erro,
  dica,
  prefixo,
  sufixo,
  obrigatorio,
  children,
}: PropsMoldura & { id: string; obrigatorio?: boolean; children: ReactNode }) {
  return (
    <div className={`campo${erro ? ' campo--erro' : ''}`}>
      <label className="campo__rotulo" htmlFor={id}>
        {rotulo}
        {obrigatorio && <span className="campo__obrigatorio" aria-hidden="true"> *</span>}
      </label>
      <div className="campo__caixa">
        {prefixo && <span className="campo__adorno">{prefixo}</span>}
        {children}
        {sufixo && <span className="campo__adorno">{sufixo}</span>}
      </div>
      {dica && !erro && (
        <p className="campo__dica" id={`${id}-dica`}>
          {dica}
        </p>
      )}
      {erro && (
        <p className="campo__mensagem-erro" id={`${id}-erro`} role="alert">
          {erro}
        </p>
      )}
    </div>
  );
}

function descritoPor(id: string, erro?: string | null, dica?: ReactNode): string | undefined {
  if (erro) return `${id}-erro`;
  if (dica) return `${id}-dica`;
  return undefined;
}

export type PropsCampo = PropsMoldura & Omit<InputHTMLAttributes<HTMLInputElement>, 'prefix'>;

/** Campo de texto com rótulo e erro: <Campo rotulo="Nome" value={nome} onChange={e => setNome(e.target.value)} erro={erros.nome} /> */
export function Campo({ rotulo, erro, dica, prefixo, sufixo, id, className, ...input }: PropsCampo) {
  const gerado = useId();
  const idCampo = id ?? gerado;
  return (
    <MolduraCampo id={idCampo} rotulo={rotulo} erro={erro} dica={dica} prefixo={prefixo} sufixo={sufixo} obrigatorio={input.required}>
      <input
        {...input}
        id={idCampo}
        className={['campo__entrada', className].filter(Boolean).join(' ')}
        aria-invalid={erro ? true : undefined}
        aria-describedby={descritoPor(idCampo, erro, dica)}
      />
    </MolduraCampo>
  );
}

export interface OpcaoSelecao {
  valor: string;
  rotulo: string;
}

export type PropsSelecao = PropsMoldura &
  SelectHTMLAttributes<HTMLSelectElement> & {
    opcoes: readonly OpcaoSelecao[];
    /** Texto da opção vazia (ex.: "Escolha…"). Sem isso, não há opção vazia. */
    vazio?: string;
  };

/** Lista de escolha com rótulo e erro. */
export function Selecao({ rotulo, erro, dica, opcoes, vazio, id, className, ...select }: PropsSelecao) {
  const gerado = useId();
  const idCampo = id ?? gerado;
  return (
    <MolduraCampo id={idCampo} rotulo={rotulo} erro={erro} dica={dica} obrigatorio={select.required}>
      <select
        {...select}
        id={idCampo}
        className={['campo__entrada', className].filter(Boolean).join(' ')}
        aria-invalid={erro ? true : undefined}
        aria-describedby={descritoPor(idCampo, erro, dica)}
      >
        {vazio !== undefined && <option value="">{vazio}</option>}
        {opcoes.map((o) => (
          <option key={o.valor} value={o.valor}>
            {o.rotulo}
          </option>
        ))}
      </select>
    </MolduraCampo>
  );
}

export type PropsAreaTexto = PropsMoldura & TextareaHTMLAttributes<HTMLTextAreaElement>;

/** Texto longo (observação). */
export function AreaTexto({ rotulo, erro, dica, id, className, ...area }: PropsAreaTexto) {
  const gerado = useId();
  const idCampo = id ?? gerado;
  return (
    <MolduraCampo id={idCampo} rotulo={rotulo} erro={erro} dica={dica} obrigatorio={area.required}>
      <textarea
        rows={3}
        {...area}
        id={idCampo}
        className={['campo__entrada', className].filter(Boolean).join(' ')}
        aria-invalid={erro ? true : undefined}
        aria-describedby={descritoPor(idCampo, erro, dica)}
      />
    </MolduraCampo>
  );
}
