import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Link } from 'react-router';
import { Icone, type NomeIcone } from './Icone.tsx';

type Variante = 'primario' | 'secundario' | 'perigo' | 'discreto';

interface PropsComuns {
  variante?: Variante;
  /** 'grande' para a ação principal da tela (ex.: "Salvar entrega"). */
  tamanho?: 'normal' | 'grande';
  icone?: NomeIcone;
  /** Ocupa a largura toda (bom no celular). */
  cheio?: boolean;
  children?: ReactNode;
}

function classes({ variante = 'primario', tamanho = 'normal', cheio }: PropsComuns, extra?: string): string {
  return ['botao', `botao--${variante}`, tamanho === 'grande' && 'botao--grande', cheio && 'botao--cheio', extra]
    .filter(Boolean)
    .join(' ');
}

export interface PropsBotao extends PropsComuns, Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** Mostra "Aguarde…" e desabilita enquanto true (evita clique duplo ao salvar). */
  carregando?: boolean;
}

/** Botão padrão. `type` é "button" por padrão; use `type="submit"` em formulários. */
export function Botao({ variante, tamanho, icone, cheio, carregando, children, className, disabled, type, ...resto }: PropsBotao) {
  return (
    <button
      {...resto}
      type={type ?? 'button'}
      className={classes({ variante, tamanho, cheio }, className)}
      disabled={disabled || carregando}
      aria-busy={carregando || undefined}
    >
      {carregando ? <span className="girador girador--pequeno" aria-hidden="true" /> : icone && <Icone nome={icone} />}
      <span>{carregando ? 'Aguarde…' : children}</span>
    </button>
  );
}

/** Link com cara de botão (navegação). */
export function BotaoLink({ para, variante, tamanho, icone, cheio, children }: PropsComuns & { para: string }) {
  return (
    <Link to={para} className={classes({ variante, tamanho, cheio })}>
      {icone && <Icone nome={icone} />}
      <span>{children}</span>
    </Link>
  );
}
