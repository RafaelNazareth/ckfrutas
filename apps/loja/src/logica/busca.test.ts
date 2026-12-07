import { describe, expect, it } from 'vitest';
import { corredores, filtrarProdutos } from './busca.ts';
import type { ProdutoLoja } from './tipos.ts';

const p = (id: string, nome: string, categoria: string, situacao: ProdutoLoja['situacao'] = 'DISPONIVEL'): ProdutoLoja => ({
  id,
  codigoCurto: 1,
  nome,
  categoria,
  unidade: 'UN',
  fracionavel: false,
  precoCentavos: 100,
  icone: null,
  fotoUrl: null,
  descricao: null,
  situacao,
});
const lista = [p('1', 'Rúcula', 'Verduras', 'ESGOTADO'), p('2', 'Maçã gala', 'Frutas'), p('3', 'Maracujá', 'Frutas')];

describe('filtrarProdutos', () => {
  it('ignora acento e maiúsculas', () => {
    expect(filtrarProdutos(lista, 'MACA', null).map((x) => x.id)).toEqual(['2']);
    expect(filtrarProdutos(lista, 'rucula', null).map((x) => x.id)).toEqual(['1']);
  });
  it('filtra por categoria e põe esgotado no fim', () => {
    expect(filtrarProdutos(lista, '', 'Frutas').map((x) => x.id)).toEqual(['2', '3']);
    expect(filtrarProdutos(lista, '', null).map((x) => x.id)).toEqual(['2', '3', '1']);
  });
});

describe('corredores (vitrine agrupada por categoria)', () => {
  it('agrupa na ordem das categorias do catálogo e pula corredor vazio', () => {
    const c = corredores(lista, ['Frutas', 'Legumes', 'Verduras']);
    expect(c.map((x) => [x.categoria, x.produtos.map((p) => p.id)])).toEqual([
      ['Frutas', ['2', '3']],
      ['Verduras', ['1']],
    ]);
  });
  it('produto sem categoria vai para "Outros"', () => {
    expect(corredores([p('9', 'Mel', null as unknown as string)], []).map((x) => x.categoria)).toEqual(['Outros']);
  });
});
