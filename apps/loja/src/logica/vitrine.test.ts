import { describe, expect, it } from 'vitest';
import { categoriaDoSlug, ordenarProdutos, slugCategoria, sugestoes } from './busca.ts';
import { repetirItens, sugestoesParaCarrinho } from './carrinho.ts';
import type { ProdutoLoja } from './tipos.ts';

const p = (id: string, nome: string, categoria: string, precoCentavos = 100, situacao: ProdutoLoja['situacao'] = 'DISPONIVEL'): ProdutoLoja => ({
  id,
  codigoCurto: Number(id),
  nome,
  categoria,
  unidade: 'UN',
  fracionavel: false,
  precoCentavos,
  icone: null,
  fotoUrl: `./fotos/${id}.webp`,
  descricao: null,
  situacao,
});

const banana = p('1', 'Banana prata', 'Frutas', 699);
const nanica = p('2', 'Banana nanica', 'Frutas', 599);
const mamao = p('3', 'Mamão formosa', 'Frutas', 799);
const maracuja = p('4', 'Maracujá azedo', 'Frutas', 1299, 'ESGOTADO');
const alface = p('5', 'Alface crespa', 'Verduras', 349);
const ovos = p('6', 'Ovos brancos (dúzia)', 'Ovos e outros', 1099);
const todos = [banana, nanica, mamao, maracuja, alface, ovos];

describe('slugCategoria / categoriaDoSlug', () => {
  it('gera endereço sem acento e sem espaço', () => {
    expect(slugCategoria('Ovos e outros')).toBe('ovos-e-outros');
    expect(slugCategoria('Legumes & Raízes')).toBe('legumes-raizes');
  });
  it('acha a categoria pelo endereço; desconhecida dá null', () => {
    expect(categoriaDoSlug('ovos-e-outros', ['Frutas', 'Ovos e outros'])).toBe('Ovos e outros');
    expect(categoriaDoSlug('carnes', ['Frutas'])).toBeNull();
  });
});

describe('sugestoes (busca enquanto digita)', () => {
  it('quem começa com o termo vem antes de quem só contém', () => {
    expect(sugestoes(todos, 'ma').map((x) => x.nome)).toEqual(['Mamão formosa', 'Maracujá azedo']);
    expect(sugestoes(todos, 'nan').map((x) => x.nome)).toEqual(['Banana nanica', 'Banana prata']);
  });
  it('palavra do meio do nome conta como começo; sem acento', () => {
    expect(sugestoes(todos, 'duzia').map((x) => x.nome)).toEqual(['Ovos brancos (dúzia)']);
    expect(sugestoes(todos, 'prata').map((x) => x.nome)).toEqual(['Banana prata']);
  });
  it('esgotado vai para o fim, respeita o limite e termo vazio não sugere nada', () => {
    expect(sugestoes(todos, 'a', 3)).toHaveLength(3);
    expect(sugestoes(todos, 'a', 10).at(-1)).toBe(maracuja);
    expect(sugestoes(todos, '   ')).toEqual([]);
  });
});

describe('ordenarProdutos', () => {
  it('menor e maior preço, nome; esgotado sempre no fim', () => {
    expect(ordenarProdutos(todos, 'menor-preco').map((x) => x.id)).toEqual(['5', '2', '1', '3', '6', '4']);
    expect(ordenarProdutos(todos, 'maior-preco').map((x) => x.id)).toEqual(['6', '3', '1', '2', '5', '4']);
    expect(ordenarProdutos(todos, 'nome').map((x) => x.id)).toEqual(['5', '2', '1', '3', '6', '4']);
  });
  it('relevância mantém a ordem do catálogo (com esgotados no fim) e não muda a lista original', () => {
    const copia = [...todos];
    expect(ordenarProdutos(todos, 'relevancia').map((x) => x.id)).toEqual(['1', '2', '3', '5', '6', '4']);
    expect(todos).toEqual(copia);
  });
});

describe('repetirItens (peça de novo)', () => {
  it('põe no carrinho o que está disponível e conta o que não está', () => {
    const r = repetirItens(
      [],
      [
        { produtoId: '1', quantidadeMilesimos: 2000 },
        { produtoId: '4', quantidadeMilesimos: 1000 },
        { produtoId: 'sumiu', quantidadeMilesimos: 1000 },
      ],
      todos,
    );
    expect(r.carrinho).toEqual([{ produtoId: '1', quantidadeMilesimos: 2000 }]);
    expect(r.adicionados).toBe(1);
    expect(r.indisponiveis).toBe(2);
  });
  it('se já está no carrinho fica com a maior quantidade', () => {
    const r = repetirItens([{ produtoId: '1', quantidadeMilesimos: 3000 }, { produtoId: '5', quantidadeMilesimos: 1000 }], [{ produtoId: '1', quantidadeMilesimos: 2000 }, { produtoId: '5', quantidadeMilesimos: 2000 }], todos);
    expect(r.carrinho).toEqual([
      { produtoId: '1', quantidadeMilesimos: 3000 },
      { produtoId: '5', quantidadeMilesimos: 2000 },
    ]);
  });
});

describe('sugestoesParaCarrinho (leve também)', () => {
  it('só disponíveis fora do carrinho, alternando categorias', () => {
    const r = sugestoesParaCarrinho(todos, [{ produtoId: '1', quantidadeMilesimos: 1000 }], 4);
    expect(r.map((x) => x.id)).toEqual(['2', '5', '6', '3']);
  });
  it('deixa de fora produtos sem foto', () => {
    const semFoto = { ...alface, fotoUrl: null };
    expect(sugestoesParaCarrinho([semFoto, ovos], [], 4).map((x) => x.id)).toEqual(['6']);
  });
});
