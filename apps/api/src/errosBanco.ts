/**
 * Classificação de erros do PostgreSQL (SQLSTATE em `erro.code`) para a sincronização do caixa (doc 11 §11.4):
 * - TRANSITORIO: vale tentar de novo (conexão, deadlock/serialização, falta de recurso, servidor reiniciando,
 *   lock indisponível). Persistindo, o lote responde 503 e o caixa reenvia com espera exponencial.
 * - DADOS: erro determinístico do dado (classes 22 e 23, exceto 23505). Reenviar não resolve: a venda vira
 *   REJEITADA com rastro no servidor.
 * - DUPLICADO: 23505 (chave repetida) — em geral outra sincronização gravou a mesma operação ao mesmo tempo.
 * - null: qualquer outro erro (bug, SQL inválido…) → erro interno (500).
 *
 * Falhas de conexão do driver `pg` que chegam SEM `code` ("Connection terminated unexpectedly", timeout do pool)
 * são embrulhadas em banco.ts num ErroConexaoBanco com code '08006' (ver `embrulharFalhaDeConexao`).
 */
export type ClasseErroBanco = 'TRANSITORIO' | 'DUPLICADO' | 'DADOS';

/** Erros de rede do Node (conexão com o banco caiu/recusou) também são transitórios. */
const ERROS_DE_REDE = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN']);

/**
 * Transitórios fora das classes 08/40/53:
 * 57P01 admin_shutdown, 57P02 crash_shutdown, 57P03 cannot_connect_now (servidor subindo), 55P03 lock_not_available.
 */
const TRANSITORIOS_AVULSOS = new Set(['57P01', '57P02', '57P03', '55P03']);

export function codigoPg(erro: unknown): string | undefined {
  const code = (erro as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
}

export function classificarErroBanco(erro: unknown): ClasseErroBanco | null {
  const code = codigoPg(erro);
  if (!code) return null;
  if (ERROS_DE_REDE.has(code)) return 'TRANSITORIO';
  if (!/^[0-9A-Z]{5}$/.test(code)) return null;
  const classe = code.slice(0, 2);
  if (classe === '08' || classe === '40' || classe === '53' || TRANSITORIOS_AVULSOS.has(code)) return 'TRANSITORIO';
  if (code === '23505') return 'DUPLICADO';
  if (classe === '22' || classe === '23') return 'DADOS';
  return null;
}

/** Mensagens do driver `pg`/pool para falha de conexão que chegam sem SQLSTATE. */
const MENSAGENS_CONEXAO =
  /connection terminated|timeout exceeded when trying to connect|connection error and is not queryable|connection timeout|cannot use a pool after calling end/i;

/** Falha de conexão com o banco (driver sem SQLSTATE), normalizada como 08006 (connection_failure). */
export class ErroConexaoBanco extends Error {
  readonly code = '08006';
  constructor(mensagem: string, options: { cause: unknown }) {
    super(`falha de conexão com o banco: ${mensagem}`, options);
    this.name = 'ErroConexaoBanco';
  }
}

/** Se `erro` é falha de conexão do driver sem `code`, devolve ErroConexaoBanco (08006); senão, o próprio erro. */
export function embrulharFalhaDeConexao(erro: unknown): unknown {
  if (codigoPg(erro) !== undefined) return erro;
  if (!(erro instanceof Error) || !MENSAGENS_CONEXAO.test(erro.message)) return erro;
  return new ErroConexaoBanco(erro.message, { cause: erro });
}

/**
 * O COMMIT foi enviado, mas a resposta não chegou (conexão caiu): não dá para saber se gravou.
 * Mantém o `code` do erro original (para quem é idempotente, como a sincronização de vendas, continua transitório),
 * mas rotas não idempotentes (fiado, estoque) NÃO devem mandar "reenvie": o handler global avisa para conferir.
 */
export class ErroCommitIncerto extends Error {
  readonly commitIncerto = true;
  readonly code: string;
  constructor(original: unknown) {
    super(`resultado incerto: a conexão falhou durante o COMMIT (${original instanceof Error ? original.message : String(original)})`, {
      cause: original,
    });
    this.name = 'ErroCommitIncerto';
    this.code = codigoPg(original) ?? '08006';
  }
}

export function ehCommitIncerto(erro: unknown): erro is ErroCommitIncerto {
  return (erro as { commitIncerto?: unknown } | null | undefined)?.commitIncerto === true;
}

/**
 * Erro no COMMIT: se o servidor RESPONDEU com um SQLSTATE que não é de conexão (ex.: 40001, 23505 em constraint
 * adiada), a transação foi desfeita com certeza → repassa o erro. Se a conexão caiu (sem resposta, 08xxx, rede,
 * 57P0x), não dá para saber → ErroCommitIncerto.
 */
export function erroNoCommit(erro: unknown): unknown {
  const e = embrulharFalhaDeConexao(erro);
  const code = codigoPg(e);
  const semResposta =
    code === undefined || ERROS_DE_REDE.has(code) || code.startsWith('08') || (code.startsWith('57P') && TRANSITORIOS_AVULSOS.has(code));
  return semResposta ? new ErroCommitIncerto(e) : e;
}
