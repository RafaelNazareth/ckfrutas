import { situacaoSaldo } from './logica.ts';
import css from './Estoque.module.css';

/** Selos "Negativo" / "Zerado" / "Em estoque" + "Esgotado" (marcado à mão). */
export function SelosSituacao({ saldoMilesimos, esgotadoManual }: { saldoMilesimos: number; esgotadoManual: boolean }) {
  const s = situacaoSaldo(saldoMilesimos);
  return (
    <span className={css.selos}>
      {s === 'NEGATIVO' && <span className="selo selo--perigo">Negativo</span>}
      {s === 'ZERADO' && <span className="selo selo--alerta">Zerado</span>}
      {s === 'OK' && !esgotadoManual && <span className="selo selo--ok">Em estoque</span>}
      {esgotadoManual && <span className="selo selo--uva">Esgotado</span>}
    </span>
  );
}
