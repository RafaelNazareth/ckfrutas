import { useMemo } from 'react';
import { formatarDinheiro } from '../../formatos.ts';
import type { Danfe } from './danfe.ts';
import { caminhoQr, matrizQr } from './qr.ts';
import f from './Fiscal.module.css';

/** QR Code em SVG (impressão pelo Windows e tela). */
export function QrCode({ texto, rotulo, className }: { texto: string; rotulo: string; className?: string }) {
  const m = useMemo(() => matrizQr(texto), [texto]);
  const n = m.length;
  return (
    <svg className={className} viewBox={`-4 -4 ${n + 8} ${n + 8}`} role="img" aria-label={rotulo} shapeRendering="crispEdges">
      <rect x="-4" y="-4" width={n + 8} height={n + 8} fill="#fff" />
      <path d={caminhoQr(m)} fill="#000" />
    </svg>
  );
}

/**
 * DANFE NFC-e para a bobina de 80 mm pelo driver do Windows (mesmo conteúdo da bobina ESC/POS).
 * Quem usa embrulha numa área que só aparece na impressão (`.impressao` do caixa ou do módulo fiscal).
 */
export function FolhaDanfe({ d }: { d: Danfe }) {
  return (
    <div className={f.danfe}>
      {d.aviso && <p className={f.danfeAviso}>{d.aviso}</p>}
      {d.cancelada && <p className={f.danfeAviso}>NOTA CANCELADA</p>}
      {d.emitente.map((l, i) => (
        <p key={i} className={i === 0 ? f.danfeEmpresa : f.danfeCentro}>
          {l}
        </p>
      ))}
      <p className={f.danfeCentro}>{d.titulo}</p>
      <hr />
      <ul className={f.danfeItens}>
        {d.itens.map((i, n) => (
          <li key={n}>
            <span className={f.danfeNome}>{i.descricao}</span>
            <span className={f.danfeLinha}>
              <span>{i.detalhe}</span>
              <span>{formatarDinheiro(i.valorCentavos)}</span>
            </span>
          </li>
        ))}
      </ul>
      <hr />
      <p className={f.danfeLinha}>
        <span>Qtde. total de itens</span>
        <span>{d.quantidadeItens}</span>
      </p>
      <p className={f.danfeLinha}>
        <span>Valor total</span>
        <span>{formatarDinheiro(d.totalProdutosCentavos)}</span>
      </p>
      {d.descontoCentavos > 0 && (
        <p className={f.danfeLinha}>
          <span>Desconto</span>
          <span>- {formatarDinheiro(d.descontoCentavos)}</span>
        </p>
      )}
      <p className={`${f.danfeLinha} ${f.danfeTotal}`}>
        <span>Valor a pagar</span>
        <span>{formatarDinheiro(d.totalCentavos)}</span>
      </p>
      <p className={f.danfeLinha}>
        <span>Forma de pagamento</span>
        <span>Valor pago</span>
      </p>
      {d.pagamentos.map((p, n) => (
        <p key={n} className={f.danfeLinha}>
          <span>{p.rotulo}</span>
          <span>{formatarDinheiro(p.valorCentavos)}</span>
        </p>
      ))}
      {d.trocoCentavos > 0 && (
        <p className={f.danfeLinha}>
          <span>Troco</span>
          <span>{formatarDinheiro(d.trocoCentavos)}</span>
        </p>
      )}
      <hr />
      <p className={f.danfeCentro}>{d.consulta}</p>
      <p className={`${f.danfeCentro} ${f.danfeChave}`}>{d.chave}</p>
      <hr />
      <p className={f.danfeCentro}>{d.consumidor}</p>
      <p className={f.danfeCentro}>{d.identificacao}</p>
      {d.protocolo && <p className={f.danfeCentro}>{d.protocolo}</p>}
      {d.qrCode && <QrCode texto={d.qrCode} rotulo="QR Code da NFC-e" className={f.danfeQr} />}
      {d.aviso && <p className={f.danfeAviso}>{d.aviso}</p>}
    </div>
  );
}
