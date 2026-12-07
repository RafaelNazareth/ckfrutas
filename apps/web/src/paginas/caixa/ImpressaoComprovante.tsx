import { formatarDataHora, formatarDinheiro } from '../../formatos.ts';
import type { Comprovante } from './comprovante.ts';
import css from './Caixa.module.css';

/**
 * Folha do comprovante. Fica escondida na tela e é a única coisa impressa (ver @media print no CSS).
 * Largura pensada para bobina de 80 mm; em impressora comum sai no canto da folha.
 */
export function ImpressaoComprovante({ c, vias = [undefined] }: { c: Comprovante; vias?: (string | undefined)[] }) {
  return (
    <div className={css.impressao} aria-hidden="true">
      {vias.map((via, n) => (
        <Via key={n} c={c} via={via} />
      ))}
    </div>
  );
}

/** Uma via do comprovante. Fiado com 2 vias (config da impressora): uma por folha (quebra de página = corte). */
function Via({ c, via }: { c: Comprovante; via: string | undefined }) {
  return (
    <div className={css.cupom}>
      <p className={css.cupomEmpresa}>{c.empresa}</p>
      <p className={css.cupomAviso}>Comprovante de venda · não é documento fiscal</p>
      {via && <p className={css.cupomVia}>{via}</p>}
      <p>
        Venda nº {c.numero} · {formatarDataHora(c.quando)}
        <br />
        Operador: {c.operador}
        {c.cliente && (
          <>
            <br />
            Cliente: {c.cliente}
          </>
        )}
      </p>
      <hr />
      <ul className={css.cupomItens}>
        {c.linhas.map((l, n) => (
          <li key={n}>
            <span className={css.cupomNome}>{l.nome}</span>
            <span className={css.cupomLinha}>
              <span>{l.conta}</span>
              <span>{formatarDinheiro(l.valorCentavos)}</span>
            </span>
          </li>
        ))}
      </ul>
      <hr />
      {c.descontoCentavos > 0 && (
        <>
          <p className={css.cupomLinha}>
            <span>Subtotal</span>
            <span>{formatarDinheiro(c.subtotalCentavos)}</span>
          </p>
          <p className={css.cupomLinha}>
            <span>Desconto</span>
            <span>- {formatarDinheiro(c.descontoCentavos)}</span>
          </p>
        </>
      )}
      <p className={`${css.cupomLinha} ${css.cupomTotal}`}>
        <span>Total</span>
        <span>{formatarDinheiro(c.totalCentavos)}</span>
      </p>
      {c.pagamentos.map((p, n) => (
        <p key={n} className={css.cupomLinha}>
          <span>{p.recebidoCentavos != null ? `${p.rotulo} recebido` : p.rotulo}</span>
          <span>{formatarDinheiro(p.recebidoCentavos ?? p.valorCentavos)}</span>
        </p>
      ))}
      {c.trocoCentavos > 0 && (
        <p className={css.cupomLinha}>
          <span>Troco</span>
          <span>{formatarDinheiro(c.trocoCentavos)}</span>
        </p>
      )}
      {c.fiado && (
        <p className={css.cupomAssinatura}>
          Anotado no fiado.
          <br />
          <br />
          ______________________________
          <br />
          Assinatura do cliente
        </p>
      )}
      <p className={css.cupomAviso}>Obrigado pela preferência!</p>
    </div>
  );
}
