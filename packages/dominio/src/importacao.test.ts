import { describe, expect, it } from 'vitest';
import {
  analisarPlanilhaClientes,
  analisarPlanilhaProdutos,
  decodificarArquivoTexto,
  ErroValorInvalido,
  lerCsv,
  lerDataPlanilha,
  lerUnidadePlanilha,
  lerValorEmReais,
  modeloPlanilhaClientes,
  modeloPlanilhaProdutos,
  normalizarTexto,
  type ClienteExistente,
  type ProdutoExistente,
} from './index.ts';

const bytes = (...b: number[]) => new Uint8Array(b);
const utf8 = (s: string) => new TextEncoder().encode(s);

describe('decodificarArquivoTexto', () => {
  it('lê UTF-8 sem BOM', () => {
    expect(decodificarArquivoTexto(utf8('Preço;Maçã'))).toEqual({ texto: 'Preço;Maçã', codificacao: 'utf-8' });
  });

  it('tira o BOM do UTF-8 (Excel "CSV UTF-8")', () => {
    const r = decodificarArquivoTexto(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('Código')]));
    expect(r.texto).toBe('Código');
  });

  it('lê Windows-1252 (Excel brasileiro "CSV separado por vírgulas")', () => {
    // "Preço;Maçã;€" em cp1252
    const r = decodificarArquivoTexto(bytes(0x50, 0x72, 0x65, 0xe7, 0x6f, 0x3b, 0x4d, 0x61, 0xe7, 0xe3, 0x3b, 0x80));
    expect(r).toEqual({ texto: 'Preço;Maçã;€', codificacao: 'windows-1252' });
  });

  it('lê UTF-16 com BOM (Excel "Texto Unicode")', () => {
    const r = decodificarArquivoTexto(bytes(0xff, 0xfe, 0x41, 0x00, 0xe7, 0x00));
    expect(r.texto).toBe('Aç');
  });

  it('recusa arquivo do Excel (.xlsx) com mensagem clara', () => {
    expect(() => decodificarArquivoTexto(bytes(0x50, 0x4b, 0x03, 0x04, 0, 0))).toThrow(/Excel.*CSV/);
    expect(() => decodificarArquivoTexto(bytes(0xd0, 0xcf, 0x11, 0xe0, 0, 0))).toThrow(ErroValorInvalido);
  });

  it('recusa arquivo vazio', () => {
    expect(() => decodificarArquivoTexto(bytes())).toThrow(/vazio/);
  });
});

describe('lerCsv', () => {
  it('detecta ponto e vírgula e ignora linhas em branco, guardando o número da linha', () => {
    const r = lerCsv('Código;Nome\r\n1;Banana\r\n\r\n;;\r\n2;Maçã\r\n');
    expect(r.separador).toBe(';');
    expect(r.linhas).toEqual([
      { numero: 1, celulas: ['Código', 'Nome'] },
      { numero: 2, celulas: ['1', 'Banana'] },
      { numero: 5, celulas: ['2', 'Maçã'] },
    ]);
  });

  it('detecta vírgula (Google Planilhas) com aspas e vírgula decimal dentro de aspas', () => {
    const r = lerCsv('Nome,Preço\n"Uva, sem semente","8,99"\n"Diz ""oi""",1\n');
    expect(r.separador).toBe(',');
    expect(r.linhas[1]!.celulas).toEqual(['Uva, sem semente', '8,99']);
    expect(r.linhas[2]!.celulas).toEqual(['Diz "oi"', '1']);
  });

  it('aceita quebra de linha dentro de aspas e conta as linhas físicas', () => {
    const r = lerCsv('Nome;Obs\n"Ana";"linha 1\nlinha 2"\n"Bia";x\n');
    expect(r.linhas[1]).toEqual({ numero: 2, celulas: ['Ana', 'linha 1\nlinha 2'] });
    expect(r.linhas[2]).toEqual({ numero: 4, celulas: ['Bia', 'x'] });
  });

  it('respeita a linha "sep=;" que o Excel às vezes põe no começo', () => {
    const r = lerCsv('sep=,\nA,B\n1,2');
    expect(r.separador).toBe(',');
    expect(r.linhas).toEqual([
      { numero: 2, celulas: ['A', 'B'] },
      { numero: 3, celulas: ['1', '2'] },
    ]);
  });

  it('detecta tabulação', () => {
    expect(lerCsv('A\tB\n1\t2').separador).toBe('\t');
  });
});

describe('normalizarTexto', () => {
  it('tira acento, caixa, pontuação e espaços repetidos', () => {
    expect(normalizarTexto('  Preço (R$) ')).toBe('preco');
    expect(normalizarTexto('Código  do Livrinho')).toBe('codigo do livrinho');
    expect(normalizarTexto('MAÇÃ')).toBe('maca');
  });
});

describe('lerValorEmReais', () => {
  it.each([
    ['R$ 8,99', 899],
    ['8,99', 899],
    ['8.99', 899],
    ['1.234,50', 123450],
    ['R$1.234,5', 123450],
    ['7', 700],
    [' 12,5 ', 1250],
    ['R$ 0,10', 10],
    ['1 234,50', 123450],
  ])('"%s" → %i centavos', (texto, centavos) => {
    expect(lerValorEmReais(texto)).toBe(centavos);
  });

  it.each(['abc', '8,999', '-5', '1,234.50', ''])('recusa "%s"', (texto) => {
    expect(() => lerValorEmReais(texto)).toThrow(ErroValorInvalido);
  });
});

describe('lerUnidadePlanilha', () => {
  it.each([
    ['kg', 'KG'],
    ['Quilo', 'KG'],
    ['por kg', 'KG'],
    ['un', 'UN'],
    ['Unidade', 'UN'],
    ['und.', 'UN'],
    ['bandeja', 'BANDEJA'],
    ['Bdj', 'BANDEJA'],
    ['dúzia', 'DUZIA'],
    ['caixa', 'CAIXA'],
    ['CX', 'CAIXA'],
    ['garrafa', 'GARRAFA'],
    ['copo', 'COPO'],
  ])('"%s" → %s', (texto, unidade) => {
    expect(lerUnidadePlanilha(texto)).toBe(unidade);
  });

  it('unidade que o sistema ainda não tem vira erro claro', () => {
    expect(() => lerUnidadePlanilha('maço')).toThrow(/"maço" ainda não existe/);
    expect(() => lerUnidadePlanilha('xyz')).toThrow(/não reconhecida/);
    expect(() => lerUnidadePlanilha('')).toThrow(/Informe/);
  });
});

describe('lerDataPlanilha', () => {
  it('aceita dd/mm/aaaa, d/m/aa e aaaa-mm-dd', () => {
    expect(lerDataPlanilha('03/11/2026', '2026-11-12')).toBe('2026-11-03');
    expect(lerDataPlanilha('3/11/26', '2026-11-12')).toBe('2026-11-03');
    expect(lerDataPlanilha('2026-11-03', '2026-11-12')).toBe('2026-11-03');
  });

  it('recusa data inexistente e data no futuro', () => {
    expect(() => lerDataPlanilha('31/02/2026', '2026-11-12')).toThrow(/não existe/);
    expect(() => lerDataPlanilha('13/11/2026', '2026-11-12')).toThrow(/futuro/);
    expect(() => lerDataPlanilha('ontem', '2026-11-12')).toThrow(/dd\/mm\/aaaa/);
  });
});

// ---------------------------------------------------------------- produtos

const existentes: ProdutoExistente[] = [
  { id: 'p1', codigoCurto: 1, nome: 'Banana Prata', unidade: 'KG', precoCentavos: 649, precoAtacadoCentavos: null, ativo: true, categoriaNome: 'Frutas' },
  { id: 'p2', codigoCurto: 7, nome: 'Morango', unidade: 'BANDEJA', precoCentavos: 1200, precoAtacadoCentavos: 1000, ativo: true, categoriaNome: 'Frutas' },
  { id: 'p3', codigoCurto: 40, nome: 'Abacaxi', unidade: 'UN', precoCentavos: 800, precoAtacadoCentavos: null, ativo: false, categoriaNome: null },
];

const csvProdutos = (corpo: string) => `CÓDIGO;Produto;Como vende;Valor;Preço atacado;Categoria\n${corpo}`;

describe('analisarPlanilhaProdutos', () => {
  it('cria produto novo com cabeçalhos tolerantes e valores brasileiros', () => {
    const p = analisarPlanilhaProdutos(csvProdutos('12;Maçã Fuji;quilo;R$ 9,99;8,50;Frutas'), []);
    expect(p.erroGeral).toBeNull();
    expect(p.itens).toHaveLength(1);
    const item = p.itens[0]!;
    expect(item).toMatchObject({ linha: 2, acao: 'CRIAR', nivel: 'ok', erros: [], avisos: [] });
    expect(item.dados).toEqual({
      codigoCurto: 12,
      codigoSugerido: false,
      nome: 'Maçã Fuji',
      unidade: 'KG',
      precoCentavos: 999,
      precoAtacadoCentavos: 850,
      categoria: 'Frutas',
      codigosBarras: [],
      vendidoOnline: null,
      descricaoSite: null,
      estoqueMinimoMilesimos: null,
    });
    expect(p.totais).toEqual({ criar: 1, atualizar: 0, igual: 0, erro: 0, aviso: 0 });
  });

  it('coluna opcional "Estoque mínimo": cria com o mínimo, atualiza quem já existe e valida pela unidade', () => {
    const csv = (corpo: string) => `Código;Produto;Como vende;Preço;Estoque mínimo\n${corpo}`;
    const novo = analisarPlanilhaProdutos(csv('12;Maçã Fuji;kg;9,99;2,5'), []).itens[0]!;
    expect(novo.dados?.estoqueMinimoMilesimos).toBe(2500);

    const atual = analisarPlanilhaProdutos(csv('7;Morango;bandeja;12,00;10'), existentes).itens[0]!;
    expect(atual.acao).toBe('ATUALIZAR');
    expect(atual.atualizar).toEqual({ estoqueMinimoMilesimos: 10_000 });
    expect(atual.mudancas).toEqual(['Estoque mínimo: — → 10 bdj']);

    const vazio = analisarPlanilhaProdutos(csv('7;Morango;bandeja;12,00;'), existentes).itens[0]!;
    expect(vazio.acao).toBe('IGUAL');

    const quebrado = analisarPlanilhaProdutos(csv('7;Morango;bandeja;12,00;1,5'), existentes).itens[0]!;
    expect(quebrado.acao).toBe('ERRO');
    expect(quebrado.erros.join(' ')).toMatch(/inteiro/);
    const texto = analisarPlanilhaProdutos(csv('7;Morango;bandeja;12,00;muito'), existentes).itens[0]!;
    expect(texto.erros.join(' ')).toMatch(/Estoque mínimo inválido/);
  });

  it('mesmo código e mesmo nome do sistema → atualizar preço (mostra o que muda)', () => {
    const p = analisarPlanilhaProdutos(csvProdutos('1;banana prata;kg;7,49;;Frutas'), existentes);
    const item = p.itens[0]!;
    expect(item.acao).toBe('ATUALIZAR');
    expect(item.existente).toEqual({ id: 'p1', codigoCurto: 1, nome: 'Banana Prata', ativo: true });
    expect(item.atualizar).toEqual({ precoCentavos: 749 });
    expect(item.mudancas).toEqual(['Preço: R$ 6,49 → R$ 7,49']);
  });

  it('sem código, acha pelo nome e atualiza', () => {
    const p = analisarPlanilhaProdutos(csvProdutos(';MORANGO;bandeja;12,00;9,50;'), existentes);
    expect(p.itens[0]).toMatchObject({ acao: 'ATUALIZAR', atualizar: { precoAtacadoCentavos: 950 } });
    expect(p.itens[0]!.dados!.codigoCurto).toBe(7);
  });

  it('nada mudou → "já está igual" (reimportar não duplica nem altera)', () => {
    const p = analisarPlanilhaProdutos(csvProdutos('7;Morango;bandeja;12,00;10,00;Frutas'), existentes);
    expect(p.itens[0]).toMatchObject({ acao: 'IGUAL', nivel: 'ok' });
    expect(p.totais.igual).toBe(1);
  });

  it('código já usado por outro produto → erro (não troca o nome de ninguém)', () => {
    const p = analisarPlanilhaProdutos(csvProdutos('7;Uva;kg;10;;'), existentes);
    expect(p.itens[0]).toMatchObject({ acao: 'ERRO', nivel: 'erro' });
    expect(p.itens[0]!.erros[0]).toMatch(/código 7 já é do produto "Morango"/);
  });

  it('nome já existe com outro código → erro', () => {
    const p = analisarPlanilhaProdutos(csvProdutos('99;Morango;bandeja;12;;'), existentes);
    expect(p.itens[0]!.erros[0]).toMatch(/"Morango" já existe no sistema com o código 7/);
  });

  it('unidade diferente da do sistema é aviso e não é trocada', () => {
    const p = analisarPlanilhaProdutos(csvProdutos('1;Banana prata;caixa;6,49;;Frutas'), existentes);
    expect(p.itens[0]).toMatchObject({ acao: 'IGUAL', nivel: 'aviso' });
    expect(p.itens[0]!.avisos[0]).toMatch(/unidade/i);
  });

  it('produto desativado é atualizado com aviso', () => {
    const p = analisarPlanilhaProdutos(csvProdutos('40;Abacaxi;un;9;;'), existentes);
    expect(p.itens[0]).toMatchObject({ acao: 'ATUALIZAR', nivel: 'aviso' });
    expect(p.itens[0]!.avisos.join(' ')).toMatch(/desativado/);
  });

  it('repetido na planilha (código ou nome) → a segunda linha vira erro', () => {
    const p = analisarPlanilhaProdutos(csvProdutos('20;Kiwi;kg;20;;\n20;Pera;kg;9;;\n21;kiwi;kg;20;;'), []);
    expect(p.itens.map((i) => i.acao)).toEqual(['CRIAR', 'ERRO', 'ERRO']);
    expect(p.itens[1]!.erros[0]).toMatch(/código 20 já aparece na linha 2/);
    expect(p.itens[2]!.erros[0]).toMatch(/"kiwi" já aparece na linha 2/);
  });

  it('sem código e produto novo → sugere o próximo código livre, com aviso', () => {
    const p = analisarPlanilhaProdutos(csvProdutos(';Caqui;kg;10;;\n;Lima;kg;5;;\n45;Coco;un;6;;'), existentes);
    expect(p.itens.map((i) => i.dados?.codigoCurto)).toEqual([46, 47, 45]);
    expect(p.itens[0]).toMatchObject({ nivel: 'aviso' });
    expect(p.itens[0]!.dados!.codigoSugerido).toBe(true);
  });

  it('erros por linha: nome vazio, preço inválido, unidade desconhecida, código fora da faixa', () => {
    const p = analisarPlanilhaProdutos(
      csvProdutos('5;;kg;10;;\n6;Uva;kg;dez;;\n8;Couve;maço;3;;\n100000;Melão;un;9;;\n9;Melancia;kg;0;;'),
      [],
    );
    expect(p.itens.every((i) => i.acao === 'ERRO')).toBe(true);
    expect(p.itens[0]!.erros).toEqual(['Informe o nome do produto']);
    expect(p.itens[1]!.erros[0]).toMatch(/Preço "dez"/);
    expect(p.itens[2]!.erros[0]).toMatch(/maço/);
    expect(p.itens[3]!.erros[0]).toMatch(/entre 1 e 99999/);
    expect(p.itens[4]!.erros[0]).toMatch(/maior que zero/);
    expect(p.totais.erro).toBe(5);
  });

  it('avisa preço alto e atacado maior que varejo', () => {
    const p = analisarPlanilhaProdutos(csvProdutos('3;Pêssego;kg;8.990;;\n4;Ameixa;kg;10;12;'), []);
    expect(p.itens[0]!.avisos[0]).toMatch(/alto/);
    expect(p.itens[1]!.avisos[0]).toMatch(/atacado maior/);
    expect(p.totais.aviso).toBe(2);
  });

  it('código de barras: valida EAN, recupera zero perdido e explica notação científica do Excel', () => {
    const p = analisarPlanilhaProdutos(
      'Código;Nome;Unidade;Preço;Código de barras\n' +
        '1;Suco;garrafa;9;7891234567895\n' +
        '2;Doce;un;5;7,89123E+12\n' +
        '3;Geleia;un;5;123\n' +
        '4;Chá;un;5;012345678905\n',
      [],
    );
    expect(p.itens[0]!.dados!.codigosBarras).toEqual(['7891234567895']);
    expect(p.itens[1]!.erros[0]).toMatch(/notação científica/);
    expect(p.itens[2]!.erros[0]).toMatch(/inválido/);
    expect(p.itens[3]!.dados!.codigosBarras).toEqual(['0012345678905']);
    expect(p.itens[3]!.avisos[0]).toMatch(/zero/);
  });

  it('coluna obrigatória faltando → erro geral explicando o que achou', () => {
    const p = analisarPlanilhaProdutos('Nome;Preço\nUva;10', []);
    expect(p.erroGeral).toMatch(/Como vende/);
    expect(p.itens).toEqual([]);
  });

  it('colunas desconhecidas são ignoradas com aviso', () => {
    const p = analisarPlanilhaProdutos('Código;Nome;Un;Preço;Fornecedor\n1;Uva;kg;10;Ceasa', []);
    expect(p.colunasIgnoradas).toEqual(['Fornecedor']);
    expect(p.itens[0]!.acao).toBe('CRIAR');
  });

  it('planilha só com cabeçalho', () => {
    const p = analisarPlanilhaProdutos('Código;Nome;Un;Preço\n', []);
    expect(p.erroGeral).toMatch(/nenhuma linha/i);
  });

  it('a planilha modelo é lida de volta, mas as linhas de exemplo viram erro (para não importar o exemplo)', () => {
    const modelo = modeloPlanilhaProdutos();
    expect(modelo.startsWith('﻿')).toBe(true);
    const p = analisarPlanilhaProdutos(modelo, []);
    expect(p.erroGeral).toBeNull();
    expect(p.itens.length).toBeGreaterThanOrEqual(2);
    expect(p.itens.every((i) => i.acao === 'ERRO' && /exemplo/.test(i.erros[0] ?? ''))).toBe(true);
  });

  it('lê "vender no site" e descrição', () => {
    const p = analisarPlanilhaProdutos('Código;Nome;Un;Preço;Vender no site;Descrição no site\n1;Uva;kg;10;sim;Doce\n2;Pera;kg;9;não;', []);
    expect(p.itens[0]!.dados).toMatchObject({ vendidoOnline: true, descricaoSite: 'Doce' });
    expect(p.itens[1]!.dados).toMatchObject({ vendidoOnline: false, descricaoSite: null });
  });
});

// ---------------------------------------------------------------- clientes

const clientes: ClienteExistente[] = [
  { id: 'c1', nome: 'Restaurante Sabor', tipo: 'ATACADO', ativo: true, temSaldoInicial: false },
  { id: 'c2', nome: 'Padaria Pão Bom', tipo: 'ATACADO', ativo: true, temSaldoInicial: true },
  { id: 'c3', nome: 'Bar do Zé', tipo: 'ATACADO', ativo: false, temSaldoInicial: null },
];
const opcoes = { hoje: '2026-11-12', dataPadrao: '2026-11-09', podeLancarSaldo: true };

describe('analisarPlanilhaClientes', () => {
  it('cria cliente novo de atacado com saldo inicial', () => {
    const p = analisarPlanilhaClientes(
      'Cliente;Contato;WhatsApp;Endereço;CPF/CNPJ;Quanto deve;Data do saldo;Obs\n' +
        'Mercearia Nova;Ana;(31) 99999-0000;Rua A, 1;;R$ 1.250,00;03/11/2026;entrega cedo\n',
      [],
      opcoes,
    );
    expect(p.erroGeral).toBeNull();
    expect(p.itens[0]).toMatchObject({ linha: 2, acao: 'CRIAR', nivel: 'ok' });
    expect(p.itens[0]!.dados).toEqual({
      nome: 'Mercearia Nova',
      tipo: 'ATACADO',
      responsavel: 'Ana',
      telefone: '(31) 99999-0000',
      documento: null,
      endereco: 'Rua A, 1',
      observacao: 'entrega cedo',
      saldoCentavos: 125000,
      dataSaldo: '2026-11-03',
    });
    expect(p.totalSaldoCentavos).toBe(125000);
  });

  it('sem data na linha usa a data padrão; saldo vazio ou zero não lança nada', () => {
    const p = analisarPlanilhaClientes('Nome;Saldo\nA;10\nB;\nC;0', [], opcoes);
    expect(p.itens.map((i) => [i.dados?.saldoCentavos, i.dados?.dataSaldo])).toEqual([
      [1000, '2026-11-09'],
      [null, null],
      [null, null],
    ]);
  });

  it('cliente já cadastrado (mesmo nome, sem acento/caixa) sem saldo inicial → lançar saldo', () => {
    const p = analisarPlanilhaClientes('Nome;Saldo\nrestaurante  sabor;300,00', clientes, opcoes);
    expect(p.itens[0]).toMatchObject({ acao: 'ATUALIZAR', existente: { id: 'c1', nome: 'Restaurante Sabor' } });
    expect(p.itens[0]!.mudancas[0]).toMatch(/Saldo inicial: R\$ 300,00/);
  });

  it('cliente que já tem saldo inicial → não lança de novo (aviso)', () => {
    const p = analisarPlanilhaClientes('Nome;Saldo\nPadaria Pao Bom;50', clientes, opcoes);
    expect(p.itens[0]).toMatchObject({ acao: 'IGUAL', nivel: 'aviso' });
    expect(p.itens[0]!.avisos[0]).toMatch(/já tem saldo inicial/);
    expect(p.totalSaldoCentavos).toBe(0);
  });

  it('cliente já cadastrado sem saldo na planilha → nada muda', () => {
    const p = analisarPlanilhaClientes('Nome;Telefone\nRestaurante Sabor;123', clientes, opcoes);
    expect(p.itens[0]).toMatchObject({ acao: 'IGUAL', nivel: 'ok' });
  });

  it('cliente inativo é avisado', () => {
    const p = analisarPlanilhaClientes('Nome;Saldo\nBar do Zé;10', clientes, opcoes);
    expect(p.itens[0]!.avisos.join(' ')).toMatch(/inativo/);
  });

  it('sem permissão de saldo inicial: cria só o cadastro, com aviso', () => {
    const p = analisarPlanilhaClientes('Nome;Saldo\nNovo;10', [], { ...opcoes, podeLancarSaldo: false });
    expect(p.itens[0]).toMatchObject({ acao: 'CRIAR', nivel: 'aviso' });
    expect(p.itens[0]!.dados!.saldoCentavos).toBeNull();
  });

  it('erros: nome vazio, saldo negativo, data futura, tipo desconhecido, telefone em notação científica, repetido', () => {
    const p = analisarPlanilhaClientes(
      'Nome;Tipo;Telefone;Saldo;Data\n' +
        ';;;10;\n' +
        'A;;;-5;\n' +
        'B;;;5;20/11/2026\n' +
        'C;mensal;;;\n' +
        'D;;3,19999E+10;;\n' +
        'E;varejo;;;\n' +
        'e;;;;\n',
      [],
      opcoes,
    );
    expect(p.itens.map((i) => i.acao)).toEqual(['ERRO', 'ERRO', 'ERRO', 'ERRO', 'ERRO', 'CRIAR', 'ERRO']);
    expect(p.itens[0]!.erros[0]).toMatch(/nome do cliente/);
    expect(p.itens[1]!.erros[0]).toMatch(/negativo/);
    expect(p.itens[2]!.erros[0]).toMatch(/futuro/);
    expect(p.itens[3]!.erros[0]).toMatch(/Tipo/);
    expect(p.itens[4]!.erros[0]).toMatch(/notação científica/);
    expect(p.itens[5]!.dados!.tipo).toBe('VAREJO');
    expect(p.itens[6]!.erros[0]).toMatch(/já aparece na linha 7/);
  });

  it('dois clientes com o mesmo nome no sistema → erro (não sabe em qual lançar)', () => {
    const dup: ClienteExistente[] = [
      { id: 'x', nome: 'Ana', tipo: 'ATACADO', ativo: true, temSaldoInicial: false },
      { id: 'y', nome: 'ANA', tipo: 'VAREJO', ativo: true, temSaldoInicial: false },
    ];
    const p = analisarPlanilhaClientes('Nome;Saldo\nAna;10', dup, opcoes);
    expect(p.itens[0]!.erros[0]).toMatch(/2 clientes/);
  });

  it('modelo de clientes: lido de volta, exemplos viram erro', () => {
    const p = analisarPlanilhaClientes(modeloPlanilhaClientes('2026-11-09'), [], opcoes);
    expect(p.erroGeral).toBeNull();
    expect(p.itens.every((i) => i.acao === 'ERRO' && /exemplo/.test(i.erros[0] ?? ''))).toBe(true);
  });

  it('coluna de nome faltando → erro geral', () => {
    expect(analisarPlanilhaClientes('Telefone;Saldo\n1;2', [], opcoes).erroGeral).toMatch(/Nome/);
  });
});

describe('repetido na planilha e já no sistema', () => {
  it('mostra só o motivo "repetido" (não acumula o conflito com o sistema)', () => {
    const p = analisarPlanilhaProdutos(csvProdutos('7;Morango;bandeja;12;;\n7;Morango;bandeja;12;;'), existentes);
    expect(p.itens[1]!.erros).toEqual(['Repetido: "Morango" já aparece na linha 2 da planilha', 'Repetido: o código 7 já aparece na linha 2 da planilha']);
  });
});
