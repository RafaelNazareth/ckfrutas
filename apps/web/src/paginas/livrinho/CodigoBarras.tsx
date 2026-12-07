import { useMemo } from 'react';
import { barrasEan13, ZONA_SILENCIO_ESQUERDA } from './ean13.ts';

const ALTURA_BARRA = 40;
const ALTURA_GUARDA = 45;
const ALTURA_TOTAL = 51;
const TAMANHO_LETRA = 9;

/**
 * EAN-13 em SVG (vetor: imprime nítido em qualquer impressora). Preto sobre branco, com zona de silêncio.
 * A largura vem do CSS (`className`); a altura acompanha pela proporção do viewBox.
 *   <CodigoBarras ean="2900012000006" className={estilos.barras} />
 */
export function CodigoBarras({ ean, className }: { ean: string; className?: string }) {
  const desenho = useMemo(() => {
    try {
      return barrasEan13(ean);
    } catch {
      return null;
    }
  }, [ean]);

  if (!desenho) return <span className={className}>Código inválido: {ean}</span>;
  const { barras, larguraTotal } = desenho;
  const z = ZONA_SILENCIO_ESQUERDA;

  return (
    <svg
      className={className}
      viewBox={`0 0 ${larguraTotal} ${ALTURA_TOTAL}`}
      preserveAspectRatio="xMidYMid meet"
      shapeRendering="crispEdges"
      role="img"
      aria-label={`Código de barras ${ean}`}
    >
      <rect x={0} y={0} width={larguraTotal} height={ALTURA_TOTAL} fill="#fff" />
      {barras.map((b) => (
        <rect key={b.x} x={b.x} y={0} width={b.largura} height={b.guarda ? ALTURA_GUARDA : ALTURA_BARRA} fill="#000" />
      ))}
      <g fill="#000" fontFamily="'OCR-B', 'Consolas', 'Courier New', monospace" fontSize={TAMANHO_LETRA} aria-hidden="true">
        <text x={z - 2} y={ALTURA_TOTAL - 2} textAnchor="end">
          {ean[0]}
        </text>
        <text x={z + 4} y={ALTURA_TOTAL - 2} textLength={40} lengthAdjust="spacing">
          {ean.slice(1, 7)}
        </text>
        <text x={z + 51} y={ALTURA_TOTAL - 2} textLength={40} lengthAdjust="spacing">
          {ean.slice(7)}
        </text>
      </g>
    </svg>
  );
}
