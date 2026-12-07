import { describe, expect, it } from 'vitest';
import { agruparPorCategoria, type ItemLivrinho } from './logica.ts';

const item = (codigoCurto: number, categoria: string | null): ItemLivrinho => ({
  codigoCurto,
  eanLivrinho: '2900001000003',
  nome: `Produto ${codigoCurto}`,
  categoria,
  unidade: 'UN',
  precoCentavos: 100,
});

describe('agruparPorCategoria', () => {
  it('mantém a ordem da API e junta por categoria; sem categoria vira "Outros"', () => {
    const grupos = agruparPorCategoria([item(1, 'Frutas'), item(2, 'Frutas'), item(5, 'Cantinho de Minas'), item(9, null)]);
    expect(grupos.map((g) => [g.titulo, g.itens.map((i) => i.codigoCurto)])).toEqual([
      ['Frutas', [1, 2]],
      ['Cantinho de Minas', [5]],
      ['Outros', [9]],
    ]);
  });

  it('categoria repetida fora de ordem continua no mesmo grupo', () => {
    const grupos = agruparPorCategoria([item(1, 'A'), item(2, 'B'), item(3, 'A')]);
    expect(grupos.map((g) => g.itens.length)).toEqual([2, 1]);
  });

  it('lista vazia', () => {
    expect(agruparPorCategoria([])).toEqual([]);
  });
});
