import { describe, expect, it } from 'vitest';
import type { Produto } from '../../api/tipos.ts';
import {
  corpoAlteracoes,
  corpoNovoProduto,
  errosPorCampo,
  filtrarProdutos,
  formularioDeProduto,
  formularioVazio,
  proximoCodigoCurto,
  validarFormulario,
} from './logica.ts';

function produto(p: Partial<Produto>): Produto {
  return {
    id: 'id-' + (p.codigoCurto ?? 1),
    codigoCurto: 1,
    eanLivrinho: '2900001000003',
    nome: 'Morango',
    categoriaId: null,
    categoriaNome: null,
    unidade: 'BANDEJA',
    precoCentavos: 1000,
    precoAtacadoCentavos: null,
    ativo: true,
    vendidoOnline: false,
    esgotadoManual: false,
    margemSegurancaMilesimos: 0,
    descricaoSite: null,
    codigosBarras: [],
    botaoCaixa: false,
    icone: null,
    versao: 1,
    saldoMilesimos: 0,
    reservadoMilesimos: 0,
    site: null,
    atualizadoEm: '2026-11-05T12:00:00Z',
    ...p,
  };
}

const lista = [
  produto({ codigoCurto: 1, nome: 'Morango', categoriaId: 'c-frutas' }),
  produto({ codigoCurto: 2, nome: 'Laranja Pêra', unidade: 'KG', categoriaId: 'c-frutas' }),
  produto({ codigoCurto: 12, nome: 'Queijo Minas', categoriaId: 'c-minas', codigosBarras: ['7891000315507'] }),
  produto({ codigoCurto: 30, nome: 'Maracujá', ativo: false }),
];

describe('filtrarProdutos', () => {
  it('sem filtro: só ativos', () => {
    expect(filtrarProdutos(lista, { busca: '', categoriaId: '', incluirInativos: false }).map((p) => p.codigoCurto)).toEqual([
      1, 2, 12,
    ]);
  });
  it('mostrar inativos', () => {
    expect(filtrarProdutos(lista, { busca: '', categoriaId: '', incluirInativos: true })).toHaveLength(4);
  });
  it('busca por nome sem acento e sem maiúscula', () => {
    expect(filtrarProdutos(lista, { busca: 'pera', categoriaId: '', incluirInativos: false }).map((p) => p.nome)).toEqual([
      'Laranja Pêra',
    ]);
    expect(filtrarProdutos(lista, { busca: 'MARACUJA', categoriaId: '', incluirInativos: true })).toHaveLength(1);
  });
  it('busca por código curto é exata (12 não traz 1 nem 2)', () => {
    expect(filtrarProdutos(lista, { busca: '12', categoriaId: '', incluirInativos: false }).map((p) => p.codigoCurto)).toEqual([
      12,
    ]);
    expect(filtrarProdutos(lista, { busca: ' 1 ', categoriaId: '', incluirInativos: false }).map((p) => p.codigoCurto)).toEqual([
      1,
    ]);
  });
  it('busca pelo código de barras de fábrica ou do livrinho (leitor no campo de busca)', () => {
    expect(
      filtrarProdutos(lista, { busca: '7891000315507', categoriaId: '', incluirInativos: false }).map((p) => p.codigoCurto),
    ).toEqual([12]);
    expect(
      filtrarProdutos(lista, { busca: '2900001000003', categoriaId: '', incluirInativos: false }).map((p) => p.codigoCurto),
    ).toContain(1);
  });
  it('filtro por categoria e "sem categoria"', () => {
    expect(
      filtrarProdutos(lista, { busca: '', categoriaId: 'c-minas', incluirInativos: false }).map((p) => p.codigoCurto),
    ).toEqual([12]);
    expect(filtrarProdutos(lista, { busca: '', categoriaId: 'sem', incluirInativos: true }).map((p) => p.codigoCurto)).toEqual([
      30,
    ]);
  });
});

describe('proximoCodigoCurto', () => {
  it('maior + 1, contando inativos (código não se reaproveita)', () => {
    expect(proximoCodigoCurto(lista)).toBe(31);
    expect(proximoCodigoCurto([])).toBe(1);
  });
  it('se chegou no limite, usa o primeiro livre', () => {
    expect(proximoCodigoCurto([produto({ codigoCurto: 1 }), produto({ codigoCurto: 99999 })])).toBe(2);
  });
});

describe('formulário', () => {
  it('validação básica na tela', () => {
    const f = formularioVazio(5);
    expect(validarFormulario(f)).toEqual({ nome: 'Informe o nome', precoCentavos: 'Informe o preço' });
    expect(validarFormulario({ ...f, nome: 'Morango', precoCentavos: 900, codigoCurto: '0' })).toEqual({
      codigoCurto: 'Use um número de 1 a 99999',
    });
    expect(validarFormulario({ ...f, nome: 'Morango', precoCentavos: 900, codigoCurto: '1,5' })).toHaveProperty('codigoCurto');
  });

  it('corpo do POST', () => {
    const f = { ...formularioVazio(7), nome: '  Abacaxi ', unidade: 'UN' as const, precoCentavos: 800, categoriaId: 'c-frutas' };
    expect(corpoNovoProduto(f)).toEqual({
      codigoCurto: 7,
      nome: 'Abacaxi',
      unidade: 'UN',
      precoCentavos: 800,
      precoAtacadoCentavos: null,
      categoriaId: 'c-frutas',
      vendidoOnline: false,
      descricaoSite: null,
      codigosBarras: [],
      botaoCaixa: false,
      estoqueMinimoMilesimos: null,
    });
    expect(corpoNovoProduto({ ...f, botaoCaixa: true })).toMatchObject({ botaoCaixa: true });
  });

  it('estoque mínimo: vazio = sem mínimo; PATCH só quando muda', () => {
    const original = produto({ estoqueMinimoMilesimos: 5000 });
    const f = formularioDeProduto(original);
    expect(f.estoqueMinimoMilesimos).toBe(5000);
    expect(corpoAlteracoes(original, f)).toEqual({});
    expect(corpoAlteracoes(original, { ...f, estoqueMinimoMilesimos: null })).toEqual({ estoqueMinimoMilesimos: null });
    // produto sem o campo (API antiga) conta como sem mínimo
    expect(corpoAlteracoes(produto({}), formularioDeProduto(produto({})))).toEqual({});
    expect(corpoAlteracoes(produto({}), { ...formularioDeProduto(produto({})), estoqueMinimoMilesimos: 3000 })).toEqual({
      estoqueMinimoMilesimos: 3000,
    });
  });

  it('tecla rápida do caixa: formulário traz o botão; PATCH só manda o que mudou', () => {
    const banana = produto({ nome: 'Banana prata', botaoCaixa: true });
    const f = formularioDeProduto(banana);
    expect(f).toMatchObject({ botaoCaixa: true });
    expect(formularioVazio(1)).toMatchObject({ botaoCaixa: false });
    expect(corpoAlteracoes(banana, f)).toEqual({});
    expect(corpoAlteracoes(banana, { ...f, botaoCaixa: false })).toEqual({ botaoCaixa: false });
  });

  it('emoji antigo (icone) não é mais editado: nem POST nem PATCH mexem nele', () => {
    const antigo = produto({ nome: 'Banana prata', botaoCaixa: true, icone: '🍌' });
    const f = formularioDeProduto(antigo);
    expect(f).not.toHaveProperty('icone');
    expect(corpoNovoProduto(f)).not.toHaveProperty('icone');
    expect(corpoAlteracoes(antigo, { ...f, nome: 'Banana nanica' })).toEqual({ nome: 'Banana nanica' });
  });

  it('PATCH manda só o que mudou', () => {
    const original = lista[2]!;
    const f = formularioDeProduto(original);
    expect(corpoAlteracoes(original, f)).toEqual({});
    expect(corpoAlteracoes(original, { ...f, precoCentavos: 1250, ativo: false })).toEqual({ precoCentavos: 1250, ativo: false });
    expect(corpoAlteracoes(original, { ...f, categoriaId: '' })).toEqual({ categoriaId: null });
    expect(corpoAlteracoes(original, { ...f, codigosBarras: [] })).toEqual({ codigosBarras: [] });
    // mesma lista em outra ordem não conta como mudança
    const dois = produto({ codigosBarras: ['7891000315507', '96385074'] });
    expect(corpoAlteracoes(dois, { ...formularioDeProduto(dois), codigosBarras: ['96385074', '7891000315507'] })).toEqual({});
  });

  it('erros da API viram erro do campo do formulário', () => {
    expect(errosPorCampo({ 'codigosBarras.1': 'código de barras inválido', nome: 'Too small' })).toEqual({
      codigosBarras: 'código de barras inválido',
      nome: 'Informe o nome (até 120 letras)',
    });
  });
});
