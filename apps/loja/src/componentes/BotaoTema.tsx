import { useTema } from '../tema.ts';
import { IconeLua, IconeSol } from './Icones.tsx';

/** Botão sol/lua do topo. Mostra o ícone do modo para onde vai (lua = escurecer, sol = clarear). */
export function BotaoTema() {
  const [tema, alternar] = useTema();
  const vaiPara = tema === 'escuro' ? 'claro' : 'escuro';
  return (
    <button type="button" className="topo__tema" onClick={alternar} aria-label={`Usar modo ${vaiPara}`} title={`Usar modo ${vaiPara}`}>
      {vaiPara === 'escuro' ? <IconeLua tamanho={22} /> : <IconeSol tamanho={22} />}
    </button>
  );
}
