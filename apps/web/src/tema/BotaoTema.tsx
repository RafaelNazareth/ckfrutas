import { Icone } from '../componentes/Icone.tsx';
import { useTema } from './tema.ts';

/** Botão sol/lua. Mostra o ícone do modo para onde vai (lua = escurecer, sol = clarear). */
export function BotaoTema({ className, comRotulo = false, rotuloClassName }: { className?: string; comRotulo?: boolean; rotuloClassName?: string }) {
  const [tema, alternar] = useTema();
  const vaiPara = tema === 'escuro' ? 'claro' : 'escuro';
  const rotulo = vaiPara === 'escuro' ? 'Modo escuro' : 'Modo claro';
  return (
    <button
      type="button"
      className={className}
      onClick={alternar}
      aria-label={`Usar modo ${vaiPara}`}
      title={`Usar modo ${vaiPara}`}
    >
      <Icone nome={vaiPara === 'escuro' ? 'lua' : 'sol'} tamanho={18} />
      {comRotulo && <span className={rotuloClassName}>{rotulo}</span>}
    </button>
  );
}
