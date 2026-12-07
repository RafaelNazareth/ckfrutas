import { describe, expect, it } from 'vitest';
import { analisarPlanilhaProdutos, lerCsv, type TotaisPrevia } from '@frutas/dominio';
import {
  assinaturaPrevia,
  enviarEmSequencia,
  itensParaEnviar,
  nomeArquivoCorrecao,
  planilhaDeCorrecao,
  resumoEnvio,
  resumoPrevia,
  type ItemImportavel,
} from './logica.ts';

const item = (linha: number, acao: ItemImportavel['acao']): ItemImportavel => ({
  linha,
  nome: `Item ${linha}`,
  acao,
  nivel: acao === 'ERRO' ? 'erro' : 'ok',
  erros: [],
  avisos: [],
  mudancas: [],
});

describe('enviarEmSequencia', () => {
  it('envia só o que foi passado, em ordem; uma falha não para as outras', async () => {
    const ordem: number[] = [];
    const progresso: string[] = [];
    const r = await enviarEmSequencia(
      [item(2, 'CRIAR'), item(3, 'CRIAR'), item(4, 'ATUALIZAR')],
      async (i) => {
        ordem.push(i.linha);
        if (i.linha === 3) throw new Error('código 3 já existe');
        if (i.linha === 4) return { ignorado: 'já tinha' };
        return 'Criado';
      },
      (f, t) => progresso.push(`${f}/${t}`),
      (e) => (e as Error).message,
    );
    expect(ordem).toEqual([2, 3, 4]);
    expect(progresso).toEqual(['0/3', '1/3', '2/3', '3/3']);
    expect(r.map((x) => x.situacao)).toEqual(['feito', 'falhou', 'ignorado']);
    expect(r[1]!.mensagem).toBe('código 3 já existe');
    expect(resumoEnvio(r)).toEqual({ feitos: 1, ignorados: 1, falhas: 1 });
  });
});

describe('itensParaEnviar / assinaturaPrevia', () => {
  it('só CRIAR e ATUALIZAR vão para a API', () => {
    const itens = [item(2, 'CRIAR'), item(3, 'IGUAL'), item(4, 'ERRO'), item(5, 'ATUALIZAR')];
    expect(itensParaEnviar(itens).map((i) => i.linha)).toEqual([2, 5]);
    expect(assinaturaPrevia(itens)).toBe('2:CRIAR|3:IGUAL|4:ERRO|5:ATUALIZAR');
  });
});

describe('resumoPrevia', () => {
  const nomes = {
    criar: ['produto novo', 'produtos novos'],
    atualizar: ['preço atualizado', 'preços atualizados'],
    igual: ['já está igual', 'já estão iguais'],
  } as { criar: [string, string]; atualizar: [string, string]; igual: [string, string] };
  const t = (p: Partial<TotaisPrevia>): TotaisPrevia => ({ criar: 0, atualizar: 0, igual: 0, erro: 0, aviso: 0, ...p });

  it('monta a frase só com o que existe', () => {
    expect(resumoPrevia(t({ criar: 38, atualizar: 4, erro: 2 }), nomes)).toBe('38 produtos novos, 4 preços atualizados e 2 linhas com erro');
    expect(resumoPrevia(t({ criar: 1 }), nomes)).toBe('1 produto novo');
    expect(resumoPrevia(t({ igual: 2, erro: 1 }), nomes)).toBe('2 já estão iguais e 1 linha com erro');
    expect(resumoPrevia(t({}), nomes)).toBe('Nenhuma linha para importar');
  });
});

describe('planilhaDeCorrecao', () => {
  it('devolve só as linhas com problema, como estavam, e a coluna Motivo — e ela é lida de volta', () => {
    const original = 'Código;Nome;Un;Preço\n1;Uva;kg;10\n2;Pera;xyz;9\n3;;kg;5\n';
    const csv = planilhaDeCorrecao(original, new Map([[3, 'Unidade "xyz" não reconhecida'], [4, 'Informe o nome']]));
    const { linhas } = lerCsv(csv);
    expect(linhas.map((l) => l.celulas)).toEqual([
      ['Código', 'Nome', 'Un', 'Preço', 'Motivo'],
      ['2', 'Pera', 'xyz', '9', 'Unidade "xyz" não reconhecida'],
      ['3', '', 'kg', '5', 'Informe o nome'],
    ]);
    // Reenviar a planilha de correção: a coluna Motivo é ignorada (vira aviso de coluna desconhecida).
    const previa = analisarPlanilhaProdutos(csv, []);
    expect(previa.erroGeral).toBeNull();
    expect(previa.colunasIgnoradas).toEqual(['Motivo']);
  });

  it('reenviar a planilha de correção substitui a coluna Motivo antiga em vez de acumular', () => {
    const csv1 = planilhaDeCorrecao('Nome;Preço\nA;x\n', new Map([[2, 'm1']]));
    const csv2 = planilhaDeCorrecao(csv1, new Map([[2, 'm2']]));
    expect(lerCsv(csv2).linhas.map((l) => l.celulas)).toEqual([
      ['Nome', 'Preço', 'Motivo'],
      ['A', 'x', 'm2'],
    ]);
  });

  it('nome do arquivo', () => {
    expect(nomeArquivoCorrecao('produtos.csv')).toBe('produtos - corrigir.csv');
    expect(nomeArquivoCorrecao('produtos - corrigir.csv')).toBe('produtos - corrigir.csv');
  });
});
