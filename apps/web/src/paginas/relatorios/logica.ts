/**
 * Contas da tela de relatórios (puras, testadas em logica.test.ts). As regras do relatório (o que entra em cada
 * canal, ticket médio, CSV) ficam em @frutas/dominio/relatorios.ts e na API; aqui só o que é da tela.
 */
import { CANAIS_RELATORIO, diaDaSemana, formatarDataBR, somarDias, type CanalRelatorio, type DataLocal, type PeriodoRelatorio, type PontoDia } from '@frutas/dominio';

export const ATALHOS = [
  { id: 'hoje', rotulo: 'Hoje' },
  { id: '7dias', rotulo: '7 dias' },
  { id: 'mes', rotulo: 'Este mês' },
  { id: 'mesPassado', rotulo: 'Mês passado' },
  { id: '30dias', rotulo: '30 dias' },
  { id: '3meses', rotulo: '3 meses' },
] as const;
export type Atalho = (typeof ATALHOS)[number]['id'];

function ultimoDiaDoMes(primeiro: DataLocal): DataLocal {
  const [a, m] = primeiro.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
}

export function periodoDoAtalho(atalho: Atalho, hoje: DataLocal): PeriodoRelatorio {
  switch (atalho) {
    case 'hoje':
      return { de: hoje, ate: hoje };
    case '7dias':
      return { de: somarDias(hoje, -6), ate: hoje };
    case 'mes':
      return { de: `${hoje.slice(0, 8)}01`, ate: hoje };
    case 'mesPassado': {
      const ultimo = somarDias(`${hoje.slice(0, 8)}01`, -1);
      return { de: `${ultimo.slice(0, 8)}01`, ate: ultimo };
    }
    case '30dias':
      return { de: somarDias(hoje, -29), ate: hoje };
    case '3meses':
      return { de: somarDias(hoje, -89), ate: hoje };
  }
}

/** Comparação com o período anterior: "+13%" (alta), "−40%" (queda), "0%"; sem base → "sem comparação". */
export function textoVariacao(v: number | null): { texto: string; tom: 'alta' | 'baixa' | 'igual' } {
  if (v === null) return { texto: 'sem comparação', tom: 'igual' };
  const pct = Math.round(v * 100);
  if (pct === 0) return { texto: '0%', tom: 'igual' };
  return pct > 0 ? { texto: `+${pct}%`, tom: 'alta' } : { texto: `−${Math.abs(pct)}%`, tom: 'baixa' };
}

export function atalhoDoPeriodo(p: PeriodoRelatorio, hoje: DataLocal): Atalho | 'personalizado' {
  for (const a of ATALHOS) {
    const x = periodoDoAtalho(a.id, hoje);
    if (x.de === p.de && x.ate === p.ate) return a.id;
  }
  return 'personalizado';
}

export function textoPeriodo(p: PeriodoRelatorio): string {
  return p.de === p.ate ? formatarDataBR(p.de) : `${formatarDataBR(p.de)} a ${formatarDataBR(p.ate)}`;
}

// ---------------------------------------------------------------- gráfico

export type Granularidade = 'dia' | 'semana' | 'mes';

export interface GrupoGrafico {
  chave: string;
  de: DataLocal;
  ate: DataLocal;
  /** Texto completo (dica e tabela): "Segunda, 02/11/2026", "Semana de 02/11 a 08/11", "Novembro de 2026". */
  rotulo: string;
  /** Texto do eixo: "2", "02/11", "nov". */
  rotuloCurto: string;
  totalCentavos: number;
  quantidade: number;
  porCanal: Record<CanalRelatorio, number>;
}

const DIAS_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const ddmm = (d: DataLocal) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/**
 * Até 62 dias: uma barra por dia. Até 186: por semana (segunda a domingo; RN-REL-06 ainda pendente, Q-024).
 * Mais que isso: por mês. Assim o gráfico nunca fica com centenas de barras finas.
 */
export function agruparSerie(serie: readonly PontoDia[]): { granularidade: Granularidade; grupos: GrupoGrafico[] } {
  const granularidade: Granularidade = serie.length <= 62 ? 'dia' : serie.length <= 186 ? 'semana' : 'mes';
  const grupos: GrupoGrafico[] = [];
  for (const p of serie) {
    const chave =
      granularidade === 'dia' ? p.data : granularidade === 'mes' ? p.data.slice(0, 7) : somarDias(p.data, -((diaDaSemana(p.data) + 6) % 7));
    let g = grupos.at(-1);
    if (!g || g.chave !== chave) {
      g = { chave, de: p.data, ate: p.data, rotulo: '', rotuloCurto: '', totalCentavos: 0, quantidade: 0, porCanal: { BALCAO: 0, ATACADO: 0, SITE: 0 } };
      grupos.push(g);
    }
    g.ate = p.data;
    g.totalCentavos += p.totalCentavos;
    g.quantidade += p.quantidade;
    for (const c of CANAIS_RELATORIO) g.porCanal[c] += p.porCanal[c];
  }
  for (const g of grupos) {
    if (granularidade === 'dia') {
      g.rotulo = `${DIAS_SEMANA[diaDaSemana(g.de)]}, ${formatarDataBR(g.de)}`;
      g.rotuloCurto = String(Number(g.de.slice(8, 10)));
    } else if (granularidade === 'semana') {
      g.rotulo = g.de === g.ate ? formatarDataBR(g.de) : `Semana de ${ddmm(g.de)} a ${ddmm(g.ate)}`;
      g.rotuloCurto = ddmm(g.de);
    } else {
      const mes = MESES[Number(g.de.slice(5, 7)) - 1]!;
      g.rotulo = `${mes} de ${g.de.slice(0, 4)}`;
      g.rotuloCurto = mes.slice(0, 3).toLowerCase();
    }
  }
  return { granularidade, grupos };
}

/** Teto "redondo" do eixo e as marcas (0 … teto), em centavos. */
export function escalaValores(maximo: number): { teto: number; marcas: number[] } {
  let passo = 2500;
  if (maximo > 0) {
    const bruto = maximo / 4;
    const potencia = 10 ** Math.floor(Math.log10(bruto));
    passo = ([1, 2, 2.5, 5, 10].find((m) => m * potencia >= bruto) ?? 10) * potencia;
  }
  const teto = maximo > 0 ? passo * Math.ceil(maximo / passo) : passo * 4;
  const marcas: number[] = [];
  for (let v = 0; v <= teto + 0.5; v += passo) marcas.push(Math.round(v));
  return { teto, marcas };
}

const formatoCurto = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

/** Rótulo de eixo: "R$ 850", "R$ 2,5 mil", "R$ 1,5 mi". */
export function valorCurto(centavos: number): string {
  const reais = centavos / 100;
  if (Math.abs(reais) >= 1_000_000) return `R$ ${formatoCurto.format(reais / 1_000_000)} mi`;
  if (Math.abs(reais) >= 1000) return `R$ ${formatoCurto.format(reais / 1000)} mil`;
  return `R$ ${Math.round(reais)}`;
}

/** 0.6 → "60%"; abaixo de 1% mas maior que zero → "<1%". */
export function percentual(fracao: number): string {
  if (fracao > 0 && fracao < 0.01) return '<1%';
  return `${Math.round(fracao * 100)}%`;
}
