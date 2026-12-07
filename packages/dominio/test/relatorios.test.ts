import { describe, expect, it } from 'vitest';
import {
  agregarProdutos,
  centavosParaCsv,
  csvDias,
  csvProdutos,
  diasDoPeriodo,
  ErroValorInvalido,
  gerarCsv,
  maisVendidos,
  MAXIMO_DIAS_RELATORIO,
  milesimosParaCsv,
  montarResumo,
  ordenarProdutos,
  periodoPadrao,
  serieDiaria,
  ticketMedioRelatorio,
  validarPeriodo,
  type LinhaProdutoVendido,
} from '../src/index.ts';

describe('período do relatório', () => {
  it('padrão: do dia 1º do mês até hoje', () => {
    expect(periodoPadrao('2026-11-12')).toEqual({ de: '2026-11-01', ate: '2026-11-12' });
    expect(periodoPadrao('2026-03-01')).toEqual({ de: '2026-03-01', ate: '2026-03-01' });
  });

  it('valida e devolve a quantidade de dias (inclusive)', () => {
    expect(validarPeriodo({ de: '2026-11-01', ate: '2026-11-12' })).toBe(12);
    expect(validarPeriodo({ de: '2026-11-12', ate: '2026-11-12' })).toBe(1);
  });

  it('recusa início depois do fim, data inexistente e período longo demais', () => {
    expect(() => validarPeriodo({ de: '2026-11-13', ate: '2026-11-12' })).toThrow(ErroValorInvalido);
    expect(() => validarPeriodo({ de: '2026-02-30', ate: '2026-03-02' })).toThrow(ErroValorInvalido);
    expect(MAXIMO_DIAS_RELATORIO).toBe(400);
    expect(validarPeriodo({ de: '2025-10-09', ate: '2026-11-12' })).toBe(400);
    expect(() => validarPeriodo({ de: '2025-10-08', ate: '2026-11-12' })).toThrow(/400 dias/);
  });

  it('lista os dias do período, atravessando mês e ano', () => {
    expect(diasDoPeriodo({ de: '2026-12-30', ate: '2027-01-02' })).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  });
});

describe('ticket médio e resumo por canal', () => {
  it('ticket médio arredonda ao centavo (metade para cima) e é zero sem vendas', () => {
    expect(ticketMedioRelatorio(1000, 3)).toBe(333);
    expect(ticketMedioRelatorio(1001, 2)).toBe(501); // 500,5 → 501
    expect(ticketMedioRelatorio(0, 0)).toBe(0);
    expect(ticketMedioRelatorio(500, 0)).toBe(0);
  });

  it('monta canais (com zero nos ausentes), total geral e participação', () => {
    const r = montarResumo({ BALCAO: { totalCentavos: 6000, quantidade: 3 }, SITE: { totalCentavos: 4000, quantidade: 1 } });
    expect(r.canais.BALCAO).toEqual({ totalCentavos: 6000, quantidade: 3, ticketMedioCentavos: 2000, participacao: 0.6 });
    expect(r.canais.ATACADO).toEqual({ totalCentavos: 0, quantidade: 0, ticketMedioCentavos: 0, participacao: 0 });
    expect(r.canais.SITE.participacao).toBe(0.4);
    expect(r.geral).toEqual({ totalCentavos: 10000, quantidade: 4, ticketMedioCentavos: 2500, participacao: 1 });
  });

  it('sem nenhuma venda: tudo zero, sem divisão por zero', () => {
    const r = montarResumo({});
    expect(r.geral).toEqual({ totalCentavos: 0, quantidade: 0, ticketMedioCentavos: 0, participacao: 0 });
  });
});

describe('série por dia', () => {
  it('preenche os dias sem venda com zero e soma por canal', () => {
    const serie = serieDiaria({ de: '2026-11-01', ate: '2026-11-03' }, [
      { data: '2026-11-01', canal: 'BALCAO', totalCentavos: 1000, quantidade: 2 },
      { data: '2026-11-01', canal: 'ATACADO', totalCentavos: 5000, quantidade: 1 },
      { data: '2026-11-03', canal: 'SITE', totalCentavos: 700, quantidade: 1 },
      { data: '2026-11-03', canal: 'BALCAO', totalCentavos: 300, quantidade: 1 },
      { data: '2026-10-31', canal: 'BALCAO', totalCentavos: 999, quantidade: 1 }, // fora do período: ignorada
    ]);
    expect(serie).toEqual([
      { data: '2026-11-01', totalCentavos: 6000, quantidade: 3, porCanal: { BALCAO: 1000, ATACADO: 5000, SITE: 0 } },
      { data: '2026-11-02', totalCentavos: 0, quantidade: 0, porCanal: { BALCAO: 0, ATACADO: 0, SITE: 0 } },
      { data: '2026-11-03', totalCentavos: 1000, quantidade: 2, porCanal: { BALCAO: 300, ATACADO: 0, SITE: 700 } },
    ]);
  });
});

const LINHAS: LinhaProdutoVendido[] = [
  { produtoId: 'p1', codigo: 10, nome: 'Laranja pera', unidade: 'KG', canal: 'BALCAO', quantidadeMilesimos: 1350, valorCentavos: 1079 },
  { produtoId: 'p1', codigo: 10, nome: 'Laranja pera', unidade: 'KG', canal: 'SITE', quantidadeMilesimos: 2000, valorCentavos: 1598 },
  { produtoId: 'p2', codigo: 20, nome: 'Morango', unidade: 'BANDEJA', canal: 'BALCAO', quantidadeMilesimos: 3000, valorCentavos: 3600 },
  { produtoId: 'p3', codigo: 30, nome: 'Abacaxi', unidade: 'UN', canal: 'SITE', quantidadeMilesimos: 1000, valorCentavos: 900 },
  { produtoId: 'p4', codigo: 40, nome: 'Banana prata', unidade: 'KG', canal: 'BALCAO', quantidadeMilesimos: 5000, valorCentavos: 2495 },
];

describe('por produto', () => {
  it('soma por produto e unidade, com o detalhe por canal', () => {
    const lista = agregarProdutos(LINHAS);
    const laranja = lista.find((p) => p.produtoId === 'p1')!;
    expect(laranja).toEqual({
      produtoId: 'p1',
      codigo: 10,
      nome: 'Laranja pera',
      unidade: 'KG',
      quantidadeMilesimos: 3350,
      valorCentavos: 2677,
      porCanal: {
        BALCAO: { quantidadeMilesimos: 1350, valorCentavos: 1079 },
        ATACADO: { quantidadeMilesimos: 0, valorCentavos: 0 },
        SITE: { quantidadeMilesimos: 2000, valorCentavos: 1598 },
      },
    });
    expect(lista).toHaveLength(4);
  });

  it('nunca soma kg com unidade: o mesmo produto em unidades diferentes vira duas linhas', () => {
    const lista = agregarProdutos([
      { produtoId: 'p9', codigo: 9, nome: 'Mamão', unidade: 'KG', canal: 'BALCAO', quantidadeMilesimos: 1500, valorCentavos: 750 },
      { produtoId: 'p9', codigo: 9, nome: 'Mamão', unidade: 'UN', canal: 'BALCAO', quantidadeMilesimos: 2000, valorCentavos: 1000 },
    ]);
    expect(lista.map((p) => [p.unidade, p.quantidadeMilesimos])).toEqual([
      ['KG', 1500],
      ['UN', 2000],
    ]);
  });

  it('filtro por canal: só os números daquele canal, sem produtos zerados', () => {
    const site = agregarProdutos(LINHAS, 'SITE');
    expect(site.map((p) => p.produtoId).sort()).toEqual(['p1', 'p3']);
    expect(site.find((p) => p.produtoId === 'p1')).toMatchObject({ quantidadeMilesimos: 2000, valorCentavos: 1598 });
  });

  it('ordena por valor, por nome e por quantidade (agrupando a unidade)', () => {
    const lista = agregarProdutos(LINHAS);
    expect(ordenarProdutos(lista, 'valor').map((p) => p.produtoId)).toEqual(['p2', 'p1', 'p4', 'p3']);
    expect(ordenarProdutos(lista, 'nome').map((p) => p.nome)).toEqual(['Abacaxi', 'Banana prata', 'Laranja pera', 'Morango']);
    // kg primeiro (maior para menor), depois as demais unidades na ordem do cadastro de unidades.
    expect(ordenarProdutos(lista, 'quantidade').map((p) => p.produtoId)).toEqual(['p4', 'p1', 'p3', 'p2']);
    expect(lista.map((p) => p.produtoId)).toEqual(agregarProdutos(LINHAS).map((p) => p.produtoId)); // não muda a original
  });

  it('mais vendidos: top N por valor e, por quantidade, separado por unidade', () => {
    const top = maisVendidos(agregarProdutos(LINHAS), 2);
    expect(top.porValor.map((p) => p.produtoId)).toEqual(['p2', 'p1']);
    expect(top.porQuantidade).toEqual([
      { unidade: 'KG', produtos: [expect.objectContaining({ produtoId: 'p4' }), expect.objectContaining({ produtoId: 'p1' })] },
      { unidade: 'UN', produtos: [expect.objectContaining({ produtoId: 'p3' })] },
      { unidade: 'BANDEJA', produtos: [expect.objectContaining({ produtoId: 'p2' })] },
    ]);
  });
});

describe('CSV para o Excel', () => {
  it('dinheiro e quantidade com vírgula decimal, sem separador de milhar', () => {
    expect(centavosParaCsv(123456)).toBe('1234,56');
    expect(centavosParaCsv(5)).toBe('0,05');
    expect(centavosParaCsv(-250)).toBe('-2,50');
    expect(milesimosParaCsv(1350, 'KG')).toBe('1,350');
    expect(milesimosParaCsv(3000, 'UN')).toBe('3');
    expect(milesimosParaCsv(12000, 'BANDEJA')).toBe('12');
  });

  it('BOM do UTF-8, separador ";", linhas CRLF e aspas quando precisa', () => {
    const csv = gerarCsv([
      ['Produto', 'Obs'],
      ['Maçã; gala', 'diz "doce"'],
      ['Linha\nquebrada', ''],
    ]);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv.slice(1)).toBe('Produto;Obs\r\n"Maçã; gala";"diz ""doce"""\r\n"Linha\nquebrada";\r\n');
  });

  it('texto que começa com = + - @ não vira fórmula no Excel', () => {
    const csv = gerarCsv([['=HYPERLINK("x")', '+55 11', '-a', '@b', 'ok']]);
    expect(csv.slice(1)).toBe(`"'=HYPERLINK(""x"")";'+55 11;'-a;'@b;ok\r\n`);
  });

  it('números já formatados (ex.: "-2,50") não ganham apóstrofo', () => {
    expect(gerarCsv([[{ numero: '-2,50' }, { numero: '1,350' }]]).slice(1)).toBe('-2,50;1,350\r\n');
  });

  it('relatório por produto', () => {
    const csv = csvProdutos(ordenarProdutos(agregarProdutos(LINHAS), 'valor'));
    const linhas = csv.slice(1).split('\r\n');
    expect(linhas[0]).toBe('Código;Produto;Unidade;Qtd. balcão;Valor balcão (R$);Qtd. site;Valor site (R$);Qtd. total;Valor total (R$)');
    expect(linhas[1]).toBe('20;Morango;bdj;3;36,00;0;0,00;3;36,00');
    expect(linhas[2]).toBe('10;Laranja pera;kg;1,350;10,79;2,000;15,98;3,350;26,77');
    expect(linhas.at(-2)).toBe(';Total;;;71,74;;24,98;;96,72');
    expect(linhas.at(-1)).toBe('');
  });

  it('relatório por dia', () => {
    const serie = serieDiaria({ de: '2026-11-01', ate: '2026-11-02' }, [
      { data: '2026-11-01', canal: 'BALCAO', totalCentavos: 1000, quantidade: 2 },
      { data: '2026-11-01', canal: 'ATACADO', totalCentavos: 5000, quantidade: 1 },
    ]);
    const linhas = csvDias(serie).slice(1).split('\r\n');
    expect(linhas).toEqual([
      'Data;Balcão (R$);Atacado (R$);Site (R$);Total (R$);Vendas',
      '01/11/2026;10,00;50,00;0,00;60,00;3',
      '02/11/2026;0,00;0,00;0,00;0,00;0',
      'Total;10,00;50,00;0,00;60,00;3',
      '',
    ]);
  });
});
