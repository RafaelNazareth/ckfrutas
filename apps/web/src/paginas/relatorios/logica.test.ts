import { describe, expect, it } from 'vitest';
import type { PontoDia } from '@frutas/dominio';
import { agruparSerie, atalhoDoPeriodo, escalaValores, periodoDoAtalho, textoPeriodo, textoVariacao, valorCurto } from './logica.ts';

describe('textoVariacao (comparação com o período anterior)', () => {
  it('alta, queda e estável', () => {
    expect(textoVariacao(0.125)).toEqual({ texto: '+13%', tom: 'alta' });
    expect(textoVariacao(-0.4)).toEqual({ texto: '−40%', tom: 'baixa' });
    expect(textoVariacao(0.001)).toEqual({ texto: '0%', tom: 'igual' });
  });
  it('sem base de comparação', () => {
    expect(textoVariacao(null)).toEqual({ texto: 'sem comparação', tom: 'igual' });
  });
});

const HOJE = '2026-11-12';

describe('atalhos de período', () => {
  it('calcula hoje, 7 dias, este mês e mês passado', () => {
    expect(periodoDoAtalho('hoje', HOJE)).toEqual({ de: HOJE, ate: HOJE });
    expect(periodoDoAtalho('7dias', HOJE)).toEqual({ de: '2026-11-06', ate: HOJE });
    expect(periodoDoAtalho('mes', HOJE)).toEqual({ de: '2026-11-01', ate: HOJE });
    expect(periodoDoAtalho('mesPassado', HOJE)).toEqual({ de: '2026-10-01', ate: '2026-10-31' });
    expect(periodoDoAtalho('mesPassado', '2026-01-15')).toEqual({ de: '2025-12-01', ate: '2025-12-31' });
    expect(periodoDoAtalho('mesPassado', '2026-03-31')).toEqual({ de: '2026-02-01', ate: '2026-02-28' });
  });

  it('reconhece qual atalho é o período (ou personalizado)', () => {
    expect(atalhoDoPeriodo({ de: '2026-11-01', ate: HOJE }, HOJE)).toBe('mes');
    expect(atalhoDoPeriodo({ de: HOJE, ate: HOJE }, HOJE)).toBe('hoje');
    expect(atalhoDoPeriodo({ de: '2026-10-01', ate: '2026-10-31' }, HOJE)).toBe('mesPassado');
    expect(atalhoDoPeriodo({ de: '2026-10-05', ate: '2026-10-20' }, HOJE)).toBe('personalizado');
  });

  it('últimos 30 dias e 3 meses (90 dias) terminando hoje', () => {
    expect(periodoDoAtalho('30dias', HOJE)).toEqual({ de: '2026-10-14', ate: HOJE });
    expect(periodoDoAtalho('3meses', HOJE)).toEqual({ de: '2026-08-15', ate: HOJE });
    expect(atalhoDoPeriodo({ de: '2026-10-14', ate: HOJE }, HOJE)).toBe('30dias');
  });

  it('texto do período', () => {
    expect(textoPeriodo({ de: HOJE, ate: HOJE })).toBe('12/11/2026');
    expect(textoPeriodo({ de: '2026-11-01', ate: HOJE })).toBe('01/11/2026 a 12/11/2026');
  });
});

const ponto = (data: string, b: number, a = 0, s = 0): PontoDia => ({
  data,
  totalCentavos: b + a + s,
  quantidade: (b ? 1 : 0) + (a ? 1 : 0) + (s ? 1 : 0),
  porCanal: { BALCAO: b, ATACADO: a, SITE: s },
});

describe('agruparSerie', () => {
  it('até 62 dias: uma barra por dia', () => {
    const g = agruparSerie([ponto('2026-11-01', 100), ponto('2026-11-02', 0, 500)]);
    expect(g.granularidade).toBe('dia');
    expect(g.grupos.map((x) => [x.rotuloCurto, x.rotulo, x.totalCentavos])).toEqual([
      ['1', 'Domingo, 01/11/2026', 100],
      ['2', 'Segunda, 02/11/2026', 500],
    ]);
  });

  it('mais de 62 dias: por semana (segunda a domingo); mais de 186: por mês', () => {
    const dias = Array.from({ length: 70 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 8, 1 + i)); // 01/09/2026 (terça) …
      return ponto(d.toISOString().slice(0, 10), 100);
    });
    const s = agruparSerie(dias);
    expect(s.granularidade).toBe('semana');
    expect(s.grupos[0]).toMatchObject({ de: '2026-09-01', ate: '2026-09-06', totalCentavos: 600, rotuloCurto: '01/09' });
    expect(s.grupos[1]).toMatchObject({ de: '2026-09-07', ate: '2026-09-13', totalCentavos: 700 });
    expect(s.grupos.reduce((t, g) => t + g.totalCentavos, 0)).toBe(7000);

    const ano = Array.from({ length: 200 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 0, 1 + i));
      return ponto(d.toISOString().slice(0, 10), 10);
    });
    const m = agruparSerie(ano);
    expect(m.granularidade).toBe('mes');
    expect(m.grupos[0]).toMatchObject({ rotuloCurto: 'jan', rotulo: 'Janeiro de 2026', totalCentavos: 310 });
    expect(m.grupos).toHaveLength(7);
  });
});

describe('escala e valores curtos', () => {
  it('teto "redondo" e 4 marcas', () => {
    expect(escalaValores(0)).toEqual({ teto: 10000, marcas: [0, 2500, 5000, 7500, 10000] });
    expect(escalaValores(83797)).toEqual({ teto: 100000, marcas: [0, 25000, 50000, 75000, 100000] });
    expect(escalaValores(1_234_567).teto).toBe(1_500_000);
  });

  it('valor curto para o eixo', () => {
    expect(valorCurto(0)).toBe('R$ 0');
    expect(valorCurto(85000)).toBe('R$ 850');
    expect(valorCurto(250000)).toBe('R$ 2,5 mil');
    expect(valorCurto(1_000_000)).toBe('R$ 10 mil');
    expect(valorCurto(150_000_000)).toBe('R$ 1,5 mi');
  });
});
