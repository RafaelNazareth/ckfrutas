import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CANAIS_RELATORIO, ROTULO_CANAL, type CanalRelatorio, type PontoDia } from '@frutas/dominio';
import { formatarDinheiro } from '../../formatos.ts';
import { agruparSerie, escalaValores, valorCurto, type GrupoGrafico } from './logica.ts';
import css from './Relatorios.module.css';

/** Classe da cor de cada canal (variáveis em Relatorios.module.css). */
export const CLASSE_CANAL: Record<CanalRelatorio, string> = {
  BALCAO: css.serieBalcao!,
  ATACADO: css.serieAtacado!,
  SITE: css.serieSite!,
};

const MARGEM = { esquerda: 64, direita: 8, topo: 12, base: 28 };
const VAO = 2; // espaço entre os segmentos empilhados
const RAIO = 4;

/** Retângulo com só os cantos de cima arredondados (a barra "nasce" da linha de base). */
function caminhoBarra(x: number, y: number, w: number, h: number, arredondar: boolean): string {
  const r = arredondar ? Math.min(RAIO, w / 2, h) : 0;
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function useLargura<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [largura, setLargura] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setLargura(el.clientWidth);
    const obs = new ResizeObserver(([e]) => setLargura(Math.floor(e!.contentRect.width)));
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  return [ref, largura] as const;
}

/**
 * Vendas por dia (ou semana/mês em períodos longos), empilhadas por canal. SVG próprio, sem biblioteca.
 * Acessível: legenda com nomes (a cor nunca é a única pista), dica ao passar o mouse/tocar e a mesma informação
 * em tabela logo abaixo.
 */
export function GraficoDias({ serie }: { serie: readonly PontoDia[] }) {
  const [caixa, largura] = useLargura<HTMLDivElement>();
  const [ativo, setAtivo] = useState<number | null>(null);
  const { granularidade, grupos } = agruparSerie(serie);
  const altura = largura < 560 ? 220 : 280;

  useEffect(() => setAtivo(null), [serie]);

  const larguraPlot = Math.max(0, largura - MARGEM.esquerda - MARGEM.direita);
  const alturaPlot = altura - MARGEM.topo - MARGEM.base;
  const maximo = Math.max(0, ...grupos.map((g) => g.totalCentavos));
  const { teto, marcas } = escalaValores(maximo);
  const faixa = grupos.length ? larguraPlot / grupos.length : 0;
  const larguraBarra = Math.max(2, Math.min(faixa * 0.68, 44));
  const y = (v: number) => MARGEM.topo + alturaPlot - (v / teto) * alturaPlot;
  // Rótulos do eixo X: no máximo um a cada ~40px.
  const pularRotulo = Math.max(1, Math.ceil(40 / Math.max(faixa, 1)));
  const nomeGrupo = granularidade === 'dia' ? 'dia' : granularidade === 'semana' ? 'semana' : 'mês';

  const g = ativo === null ? null : grupos[ativo];
  const xDica = g && ativo !== null ? MARGEM.esquerda + faixa * ativo + faixa / 2 : 0;

  return (
    <div className={css.grafico}>
      <ul className={css.legenda} aria-label="Legenda">
        {CANAIS_RELATORIO.map((c) => (
          <li key={c}>
            <span className={`${css.amostra} ${CLASSE_CANAL[c]}`} aria-hidden="true" />
            {ROTULO_CANAL[c]}
          </li>
        ))}
        {granularidade !== 'dia' && <li className="texto-suave">Uma barra por {nomeGrupo}</li>}
      </ul>

      <div ref={caixa} className={css.areaGrafico} onMouseLeave={() => setAtivo(null)}>
        {largura > 0 && (
          <svg
            width={largura}
            height={altura}
            role="img"
            aria-label={`Gráfico de barras: vendas por ${nomeGrupo}, maior valor ${formatarDinheiro(maximo)}. Os números estão na tabela abaixo.`}
          >
            {marcas.map((m) => (
              <g key={m}>
                <line
                  x1={MARGEM.esquerda}
                  x2={largura - MARGEM.direita}
                  y1={y(m)}
                  y2={y(m)}
                  className={m === 0 ? css.eixoBase : css.linhaGrade}
                />
                <text x={MARGEM.esquerda - 8} y={y(m)} dy="0.32em" textAnchor="end" className={css.rotuloEixo}>
                  {valorCurto(m)}
                </text>
              </g>
            ))}

            {grupos.map((grupo, i) => {
              const x0 = MARGEM.esquerda + faixa * i;
              const xb = x0 + (faixa - larguraBarra) / 2;
              let base = y(0);
              const visiveis = CANAIS_RELATORIO.filter((c) => grupo.porCanal[c] > 0);
              return (
                <g key={grupo.chave}>
                  {ativo === i && <rect x={x0} y={MARGEM.topo} width={faixa} height={alturaPlot} className={css.colunaAtiva} />}
                  {visiveis.map((c, n) => {
                    const h = (grupo.porCanal[c] / teto) * alturaPlot;
                    const topo = base - h;
                    // Vão de 2px entre segmentos (só se o segmento tiver altura para isso).
                    const hDesenho = n > 0 && h > VAO + 1 ? h - VAO : h;
                    const d = caminhoBarra(xb, topo, larguraBarra, hDesenho, n === visiveis.length - 1);
                    base = topo;
                    return <path key={c} d={d} className={`${css.barra} ${CLASSE_CANAL[c]}`} />;
                  })}
                  {i % pularRotulo === 0 && (
                    <text x={x0 + faixa / 2} y={altura - 8} textAnchor="middle" className={css.rotuloEixo}>
                      {grupo.rotuloCurto}
                    </text>
                  )}
                  {/* Alvo do mouse/toque: a coluna inteira, maior que a barra. */}
                  <rect
                    x={x0}
                    y={MARGEM.topo}
                    width={faixa}
                    height={alturaPlot}
                    fill="transparent"
                    onMouseEnter={() => setAtivo(i)}
                    onClick={() => setAtivo((a) => (a === i ? null : i))}
                  />
                </g>
              );
            })}
          </svg>
        )}
        {g && <Dica grupo={g} x={xDica} largura={largura} />}
      </div>

      <details className={css.tabelaGrafico}>
        <summary>Ver os números em tabela</summary>
        <div className={css.rolagem}>
          <table className={css.tabelaNumeros}>
            <caption className={css.soLeitor}>Vendas por {nomeGrupo}</caption>
            <thead>
              <tr>
                <th scope="col">{granularidade === 'dia' ? 'Dia' : granularidade === 'semana' ? 'Semana' : 'Mês'}</th>
                {CANAIS_RELATORIO.map((c) => (
                  <th key={c} scope="col" className="a-direita">
                    {ROTULO_CANAL[c]}
                  </th>
                ))}
                <th scope="col" className="a-direita">
                  Total
                </th>
                <th scope="col" className="a-direita">
                  Vendas
                </th>
              </tr>
            </thead>
            <tbody>
              {grupos.map((x) => (
                <tr key={x.chave}>
                  <th scope="row" className={css.celulaDia}>
                    {x.rotulo}
                  </th>
                  {CANAIS_RELATORIO.map((c) => (
                    <td key={c} className="a-direita numero">
                      {formatarDinheiro(x.porCanal[c])}
                    </td>
                  ))}
                  <td className="a-direita numero">
                    <strong>{formatarDinheiro(x.totalCentavos)}</strong>
                  </td>
                  <td className="a-direita numero">{x.quantidade}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function Dica({ grupo, x, largura }: { grupo: GrupoGrafico; x: number; largura: number }) {
  const LARGURA_DICA = 220;
  const esquerda = Math.min(Math.max(8, x - LARGURA_DICA / 2), Math.max(8, largura - LARGURA_DICA - 8));
  return (
    <div className={css.dica} style={{ left: esquerda, width: LARGURA_DICA }} role="status">
      <p className={css.dicaTitulo}>{grupo.rotulo}</p>
      <p className={css.dicaQtd}>
        {grupo.quantidade} {grupo.quantidade === 1 ? 'venda' : 'vendas'}
      </p>
      <ul>
        {CANAIS_RELATORIO.map((c) => (
          <li key={c}>
            <span className={`${css.amostra} ${CLASSE_CANAL[c]}`} aria-hidden="true" />
            <span>{ROTULO_CANAL[c]}</span>
            <span className="numero">{formatarDinheiro(grupo.porCanal[c])}</span>
          </li>
        ))}
      </ul>
      <p className={css.dicaTotal}>
        <span>Total</span>
        <span className="numero">{formatarDinheiro(grupo.totalCentavos)}</span>
      </p>
    </div>
  );
}
