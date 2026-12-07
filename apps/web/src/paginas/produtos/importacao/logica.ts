/**
 * Lógica da tela de importação por planilha (sem React, testável). Usada por produtos e por clientes.
 * A leitura/validação da planilha fica no domínio (`@frutas/dominio`, importacao.ts); aqui só o envio e os textos.
 */
import { gerarCsvExcel, lerCsv, type AcaoImportacao, type NivelLinha, type TotaisPrevia } from '@frutas/dominio';

/** O mínimo que a tela precisa de cada linha da prévia (ItemPreviaProduto e ItemPreviaCliente servem). */
export interface ItemImportavel {
  linha: number;
  nome: string;
  acao: AcaoImportacao;
  nivel: NivelLinha;
  erros: string[];
  avisos: string[];
  mudancas: string[];
}

/** Resultado do envio de uma linha. `ignorado` = nada a fazer (ex.: o saldo inicial já tinha sido lançado). */
export interface ResultadoEnvio {
  linha: number;
  nome: string;
  situacao: 'feito' | 'ignorado' | 'falhou';
  mensagem: string;
}

/** Só estas linhas vão para a API; IGUAL e ERRO ficam de fora. */
export function itensParaEnviar<I extends ItemImportavel>(itens: readonly I[]): I[] {
  return itens.filter((i) => i.acao === 'CRIAR' || i.acao === 'ATUALIZAR');
}

/**
 * Envia linha a linha, em ordem. Uma falha NÃO para as outras: vira `falhou` com a mensagem do erro.
 * `enviar` devolve o texto do que foi feito (ou `{ ignorado: 'motivo' }`).
 */
export async function enviarEmSequencia<I extends ItemImportavel>(
  itens: readonly I[],
  enviar: (item: I) => Promise<string | { ignorado: string }>,
  aoProgredir: (feitos: number, total: number) => void,
  mensagemDeErro: (e: unknown) => string,
): Promise<ResultadoEnvio[]> {
  const resultados: ResultadoEnvio[] = [];
  aoProgredir(0, itens.length);
  for (const [n, item] of itens.entries()) {
    try {
      const r = await enviar(item);
      resultados.push(
        typeof r === 'string'
          ? { linha: item.linha, nome: item.nome, situacao: 'feito', mensagem: r }
          : { linha: item.linha, nome: item.nome, situacao: 'ignorado', mensagem: r.ignorado },
      );
    } catch (e) {
      resultados.push({ linha: item.linha, nome: item.nome, situacao: 'falhou', mensagem: mensagemDeErro(e) });
    }
    aoProgredir(n + 1, itens.length);
  }
  return resultados;
}

/** Assinatura das ações da prévia: se mudar entre a prévia e o "Importar", o sistema mudou e é preciso conferir de novo. */
export function assinaturaPrevia(itens: readonly ItemImportavel[]): string {
  return itens.map((i) => `${i.linha}:${i.acao}`).join('|');
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export interface NomesResumo {
  /** ['produto novo', 'produtos novos'] */
  criar: [string, string];
  /** ['preço atualizado', 'preços atualizados'] */
  atualizar: [string, string];
  /** ['já está igual', 'já estão iguais'] */
  igual: [string, string];
}

/** "38 produtos novos, 4 preços atualizados, 2 linhas com erro" (só o que tem). */
export function resumoPrevia(t: TotaisPrevia, nomes: NomesResumo): string {
  const partes: string[] = [];
  if (t.criar) partes.push(plural(t.criar, ...nomes.criar));
  if (t.atualizar) partes.push(plural(t.atualizar, ...nomes.atualizar));
  if (t.igual) partes.push(plural(t.igual, ...nomes.igual));
  if (t.erro) partes.push(plural(t.erro, 'linha com erro', 'linhas com erro'));
  if (partes.length === 0) return 'Nenhuma linha para importar';
  if (partes.length === 1) return partes[0]!;
  return `${partes.slice(0, -1).join(', ')} e ${partes.at(-1)}`;
}

/** "36 feitos, 2 falharam" para o fim da importação. */
export function resumoEnvio(r: readonly ResultadoEnvio[]): { feitos: number; ignorados: number; falhas: number } {
  return {
    feitos: r.filter((x) => x.situacao === 'feito').length,
    ignorados: r.filter((x) => x.situacao === 'ignorado').length,
    falhas: r.filter((x) => x.situacao === 'falhou').length,
  };
}

/**
 * CSV só com as linhas que deram problema, iguais às da planilha original + coluna "Motivo",
 * para a pessoa corrigir e reenviar (a coluna Motivo é ignorada na próxima leitura).
 */
export function planilhaDeCorrecao(textoOriginal: string, motivos: ReadonlyMap<number, string>): string {
  const { linhas } = lerCsv(textoOriginal);
  const [cabecalho, ...dados] = linhas;
  if (!cabecalho) return gerarCsvExcel([['Motivo']]);
  const largura = Math.max(cabecalho.celulas.length, ...dados.map((l) => l.celulas.length));
  const completar = (c: string[]) => [...c, ...Array<string>(largura - c.length).fill('')];
  const semMotivoAntigo = (c: string[]) => c.filter((_, i) => cabecalho.celulas[i]?.trim().toLowerCase() !== 'motivo');
  return gerarCsvExcel([
    [...semMotivoAntigo(completar(cabecalho.celulas)), 'Motivo'],
    ...dados
      .filter((l) => motivos.has(l.numero))
      .map((l) => [...semMotivoAntigo(completar(l.celulas)), motivos.get(l.numero) ?? '']),
  ]);
}

/** Nome do arquivo de correção: "produtos.csv" → "produtos - corrigir.csv". */
export function nomeArquivoCorrecao(nome: string): string {
  const base = nome.replace(/\.(csv|txt)$/i, '').replace(/ - corrigir$/i, '');
  return `${base || 'planilha'} - corrigir.csv`;
}
