import type { ReactNode } from 'react';
import { Campo } from '../../componentes/index.ts';
import { paraCampoDataHora } from './logica.ts';
import css from './fiado.module.css';

export interface PropsCampoQuando {
  /** null = agora; senão "AAAA-MM-DDTHH:mm" no relógio da loja. */
  valor: string | null;
  aoMudar: (v: string | null) => void;
  erro?: string | null;
}

/** "Quando foi?": Agora (padrão) · Ontem · Outra data/hora. A API recusa data no futuro. */
export function CampoQuando({ valor, aoMudar, erro }: PropsCampoQuando) {
  const agora = paraCampoDataHora();
  const ontem = paraCampoDataHora(new Date(Date.now() - 24 * 3600_000));
  const ehOntem = valor !== null && valor.slice(0, 10) === ontem.slice(0, 10);
  const modo = valor === null ? 'agora' : ehOntem ? 'ontem' : 'outra';

  return (
    <div className="formulario">
      <fieldset className={css.segmentos}>
        <legend>Quando foi?</legend>
        <Segmento ativo={modo === 'agora'} onClick={() => aoMudar(null)}>
          Agora
        </Segmento>
        <Segmento ativo={modo === 'ontem'} onClick={() => aoMudar(ontem)}>
          Ontem
        </Segmento>
        <Segmento ativo={modo === 'outra'} onClick={() => aoMudar(valor && modo === 'outra' ? valor : agora)}>
          Outra data
        </Segmento>
      </fieldset>
      {valor !== null && (
        <Campo
          rotulo="Data e hora"
          type="datetime-local"
          value={valor}
          max={agora}
          required
          erro={erro}
          dica="Não pode ser no futuro."
          onChange={(e) => aoMudar(e.target.value || null)}
        />
      )}
    </div>
  );
}

export function Segmento({ ativo, onClick, children }: { ativo: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={`${css.segmento}${ativo ? ` ${css.segmentoAtivo}` : ''}`} aria-pressed={ativo} onClick={onClick}>
      {children}
    </button>
  );
}
