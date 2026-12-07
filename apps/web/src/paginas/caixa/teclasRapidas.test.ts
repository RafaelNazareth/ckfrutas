import { describe, expect, it } from 'vitest';
import { eanDoLivrinho } from '@frutas/dominio';
import { abaValida, fotosParaPreaquecer, GRUPO_SEM_CATEGORIA, montarTeclasRapidas, precoPorUnidade } from './teclasRapidas.ts';
import { situacaoDoCaixa } from './situacao.ts';
import { notasSugeridas } from './teclasPagamento.ts';
import { obterPesoDaBalanca } from './balanca.ts';
import type { ProdutoCaixa } from './tipos.ts';

function produto(p: Partial<ProdutoCaixa> & Pick<ProdutoCaixa, 'codigoCurto' | 'nome'>): ProdutoCaixa {
  return {
    id: `p${p.codigoCurto}`,
    eanLivrinho: eanDoLivrinho(p.codigoCurto),
    categoriaNome: null,
    unidade: 'KG',
    fracionavel: true,
    precoCentavos: 699,
    codigosBarras: [],
    esgotado: false,
    saldoMilesimos: 0,
    ...p,
  };
}

describe('teclas rápidas', () => {
  const BANANA = produto({ codigoCurto: 1, nome: 'Banana prata', categoriaNome: 'Frutas', botaoCaixa: true, fotoUrl: '/api/loja/fotos/banana' });
  const MACA = produto({ codigoCurto: 2, nome: 'Maçã gala', categoriaNome: 'Frutas', botaoCaixa: true });
  const ALFACE = produto({ codigoCurto: 20, nome: 'Alface', categoriaNome: 'Verduras', botaoCaixa: true, unidade: 'UN', fracionavel: false });
  const OVO = produto({ codigoCurto: 40, nome: 'Ovos', categoriaNome: null, botaoCaixa: true, unidade: 'UN', fracionavel: false });
  const SUCO = produto({ codigoCurto: 30, nome: 'Suco de uva', categoriaNome: 'Bebidas', botaoCaixa: false });
  /** Catálogo antigo guardado no IndexedDB: sem botaoCaixa nem fotoUrl. */
  const ANTIGO = produto({ codigoCurto: 50, nome: 'Abacate', categoriaNome: 'Frutas' });

  it('só entra quem tem botaoCaixa: true (ausente conta como false)', () => {
    const grupos = montarTeclasRapidas([SUCO, ANTIGO, BANANA]);
    expect(grupos).toEqual([{ categoria: 'Frutas', produtos: [BANANA] }]);
  });

  it('agrupa por categoria em ordem alfabética, "Outros" (sem categoria) por último', () => {
    const grupos = montarTeclasRapidas([OVO, ALFACE, MACA, BANANA]);
    expect(grupos.map((g) => g.categoria)).toEqual(['Frutas', 'Verduras', GRUPO_SEM_CATEGORIA]);
    expect(grupos[2]!.produtos).toEqual([OVO]);
  });

  it('dentro do grupo, por nome (acento não atrapalha)', () => {
    const ABACAXI = produto({ codigoCurto: 3, nome: 'Abacaxi', categoriaNome: 'Frutas', botaoCaixa: true });
    const grupos = montarTeclasRapidas([MACA, BANANA, ABACAXI]);
    expect(grupos[0]!.produtos.map((p) => p.nome)).toEqual(['Abacaxi', 'Banana prata', 'Maçã gala']);
  });

  it('categoria só com espaços conta como sem categoria', () => {
    const X = produto({ codigoCurto: 9, nome: 'Xuxu', categoriaNome: '  ', botaoCaixa: true });
    expect(montarTeclasRapidas([X])[0]!.categoria).toBe(GRUPO_SEM_CATEGORIA);
  });

  it('nenhum produto marcado: lista vazia', () => {
    expect(montarTeclasRapidas([SUCO, ANTIGO])).toEqual([]);
  });

  it('aba: mantém a escolhida se existir; senão a primeira; sem grupos, null', () => {
    const grupos = montarTeclasRapidas([OVO, ALFACE, BANANA]);
    expect(abaValida(grupos, 'Verduras')).toBe('Verduras');
    expect(abaValida(grupos, 'Legumes')).toBe('Frutas');
    expect(abaValida(grupos, null)).toBe('Frutas');
    expect(abaValida([], 'Frutas')).toBeNull();
  });

  it('fotos para deixar guardadas: teclas rápidas primeiro, sem repetir, sem vazio', () => {
    const suco = { ...SUCO, fotoUrl: '/api/loja/fotos/suco' };
    const alface = { ...ALFACE, fotoUrl: '/api/loja/fotos/alface' };
    const repetida = produto({ codigoCurto: 60, nome: 'Banana nanica', fotoUrl: '/api/loja/fotos/banana' });
    const vazia = produto({ codigoCurto: 61, nome: 'Caqui', fotoUrl: '  ' });
    expect(fotosParaPreaquecer([suco, BANANA, MACA, ANTIGO, alface, repetida, vazia])).toEqual([
      '/api/loja/fotos/banana',
      '/api/loja/fotos/alface',
      '/api/loja/fotos/suco',
    ]);
    expect(fotosParaPreaquecer([])).toEqual([]);
  });

  it('limite de fotos guardadas', () => {
    const muitos = Array.from({ length: 10 }, (_, n) => produto({ codigoCurto: 100 + n, nome: `P${n}`, fotoUrl: `/f/${n}` }));
    expect(fotosParaPreaquecer(muitos, 3)).toEqual(['/f/0', '/f/1', '/f/2']);
  });

  it('preço por unidade', () => {
    expect(precoPorUnidade(BANANA).replace(/\s/g, ' ')).toBe('R$ 6,99/kg');
    expect(precoPorUnidade(ALFACE).replace(/\s/g, ' ')).toBe('R$ 6,99/un');
  });
});

describe('indicador de situação do caixa', () => {
  it('tudo enviado = verde', () => {
    expect(situacaoDoCaixa({ conexao: 'ONLINE', pendentes: 0, rejeitadas: 0 })).toEqual({ nivel: 'ok', texto: 'Tudo enviado' });
  });
  it('fila esperando = amarelo, com singular e plural', () => {
    expect(situacaoDoCaixa({ conexao: 'ONLINE', pendentes: 1, rejeitadas: 0 })).toEqual({ nivel: 'alerta', texto: '1 venda aguardando envio' });
    expect(situacaoDoCaixa({ conexao: 'ONLINE', pendentes: 3, rejeitadas: 0 }).texto).toBe('3 vendas aguardando envio');
  });
  it('sem internet = vermelho; diz quantas estão guardadas', () => {
    expect(situacaoDoCaixa({ conexao: 'OFFLINE', pendentes: 0, rejeitadas: 0 })).toEqual({ nivel: 'perigo', texto: 'Sem internet' });
    expect(situacaoDoCaixa({ conexao: 'OFFLINE', pendentes: 2, rejeitadas: 0 }).texto).toBe('Sem internet · 2 vendas guardadas');
  });
  it('venda recusada vem antes de tudo (precisa de ação)', () => {
    expect(situacaoDoCaixa({ conexao: 'OFFLINE', pendentes: 2, rejeitadas: 1 })).toEqual({ nivel: 'perigo', texto: '1 venda com problema' });
  });
  it('conferindo ao abrir: neutro, sem assustar', () => {
    expect(situacaoDoCaixa({ conexao: 'VERIFICANDO', pendentes: 0, rejeitadas: 0 }).nivel).toBe('neutro');
    expect(situacaoDoCaixa({ conexao: 'VERIFICANDO', pendentes: 1, rejeitadas: 0 }).nivel).toBe('alerta');
  });
});

describe('notas sugeridas no dinheiro', () => {
  it('falta R$ 27,61: arredonda para 30 e oferece 50 e 100', () => {
    expect(notasSugeridas(2761)).toEqual([3000, 5000, 10000]);
  });
  it('falta R$ 8,00: 10, 20, 50, 100', () => {
    expect(notasSugeridas(800)).toEqual([1000, 2000, 5000, 10000]);
  });
  it('valor exato de nota não se repete (tem botão "Valor exato")', () => {
    expect(notasSugeridas(2000)).toEqual([5000, 10000]);
  });
  it('acima de R$ 100: arredondamentos', () => {
    expect(notasSugeridas(14320)).toEqual([15000, 20000]);
  });
  it('nada falta: nenhuma', () => {
    expect(notasSugeridas(0)).toEqual([]);
  });
});

describe('balança (etapa C pendente)', () => {
  it('hoje não lê peso: o caixa pede o peso digitado', async () => {
    expect(await obterPesoDaBalanca()).toBeNull();
  });
});
