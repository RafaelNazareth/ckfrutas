/**
 * Núcleo da demonstração: a API REAL (apps/api: criarApp, rotas, regras, migrações, semeadura) sobre um Banco
 * qualquer. No navegador o Banco é o PGlite guardado no aparelho (navegador.ts); nos testes, PGlite em memória.
 *
 * Nada aqui fala com a rede: `processar()` atende a requisição dentro da página (ver fastify.ts e interceptar.ts).
 */
import './shims/buffer-global.ts';
import { aplicarMigracoes, type Banco } from '../../../apps/api/src/banco.ts';
import { criarApp } from '../../../apps/api/src/app.ts';
import { criarUsuario } from '../../../apps/api/src/rotas/usuarios.ts';
import { GatewaySimulado } from '../../../apps/api/src/pagamento/simulado.ts';
import { semearDemo } from '../../../apps/api/src/scripts/semeadorDemo.ts';
import { LOGINS_DEMO } from './logins.ts';
import type { FastifyNavegador, RequisicaoBruta, RespostaBruta } from './fastify.ts';

/**
 * Sobe quando os DADOS de demonstração mudam de forma incompatível: quem já abriu a demo antes ganha um banco
 * novo na próxima visita (as migrações novas, sozinhas, são aplicadas sem apagar nada).
 */
export const VERSAO_DEMO = 1;

export { LOGINS_DEMO };

/** Origem fictícia usada pela semeadura (as chamadas nunca saem da página). */
export const ORIGEM_INTERNA = 'http://demo.interna';

export interface Migracao {
  nome: string;
  sql: string;
}

export interface Processador {
  processar(r: RequisicaoBruta): Promise<RespostaBruta>;
}

export interface OpcoesPreparo {
  migracoes: Migracao[];
  /** Etapa de fotos (navegador: baixa img/produtos do próprio site). Sem ela, os produtos ficam sem foto. */
  semearFotos?: (api: typeof fetch, tokenAdmin: string) => Promise<void>;
  aoProgresso?: (etapa: string) => void;
}

/** A API de verdade, montada sobre o Fastify de bolso (o alias de 'fastify' aponta para fastify.ts). */
export async function criarProcessador(banco: Banco): Promise<Processador> {
  const app = (await criarApp({ banco, gateway: new GatewaySimulado() })) as unknown as FastifyNavegador;
  return { processar: (r) => app.processar(r) };
}

/** `fetch` que entrega direto ao processador (usado pela semeadura e pelo interceptador). */
export function fetchInterno(p: Processador): typeof fetch {
  return async (entrada, init) => {
    const req = new Request(entrada instanceof URL ? entrada.href : entrada, init);
    const url = new URL(req.url);
    const cabecalhos: Record<string, string> = {};
    req.headers.forEach((v, k) => (cabecalhos[k] = v));
    const corpo = req.body ? new Uint8Array(await req.arrayBuffer()) : undefined;
    const r = await p.processar({ metodo: req.method, url: url.pathname + url.search, cabecalhos, corpo });
    return new Response(r.corpo as BodyInit | null, { status: r.status, headers: r.cabecalhos });
  };
}

/** Versão dos dados de demonstração gravada no banco (null = banco sem a demonstração completa). */
export async function versaoGravada(banco: Banco): Promise<number | null> {
  const [t] = await banco.query<{ t: string | null }>(`SELECT to_regclass('public.demo_preparo')::text AS t`);
  if (!t?.t) return null;
  const [l] = await banco.query<{ versao: number }>('SELECT versao FROM demo_preparo LIMIT 1');
  return l ? Number(l.versao) : null;
}

async function temTabelas(banco: Banco): Promise<boolean> {
  const [l] = await banco.query<{ n: unknown }>(
    `SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = 'public'`,
  );
  return Number(l?.n ?? 0) > 0;
}

/** Apaga TUDO do banco da demonstração (botão "Recomeçar demonstração" e troca de VERSAO_DEMO). */
export async function zerarBanco(banco: Banco): Promise<void> {
  await banco.query('DROP SCHEMA public CASCADE');
  await banco.query('CREATE SCHEMA public');
}

/**
 * Deixa o banco pronto: migrações sempre (idempotente); se ainda não tem os dados da demonstração (ou a versão
 * mudou, ou uma semeadura anterior parou no meio), zera e semeia de novo. Devolve true se semeou agora.
 * Quem chama garante que só UMA aba faz isso por vez (navegador.ts usa navigator.locks).
 */
export async function prepararBanco(banco: Banco, o: OpcoesPreparo): Promise<boolean> {
  const versao = await versaoGravada(banco);
  if (versao === VERSAO_DEMO) {
    await aplicarMigracoes(banco, o.migracoes);
    return false;
  }
  o.aoProgresso?.('Criando o banco de dados');
  if (await temTabelas(banco)) await zerarBanco(banco);
  await aplicarMigracoes(banco, o.migracoes);

  const admin = await criarAdminDemo(banco);

  const api = fetchInterno(await criarProcessador(banco));
  await semearDemo({
    apiUrl: ORIGEM_INTERNA,
    adminLogin: admin.login,
    adminSenha: admin.senha,
    demoSenha: admin.senha,
    fetch: api,
    aoProgresso: o.aoProgresso,
    semearFotos: o.semearFotos ? (token) => o.semearFotos!(api, token) : undefined,
  });

  await gravarMarcaDemo(banco);
  return true;
}

/** Admin da demonstração (Ketlyn); os outros logins são criados pela semeadura. */
export async function criarAdminDemo(banco: Banco) {
  const [admin] = LOGINS_DEMO;
  await criarUsuario(banco, { nome: 'Ketlyn (dona)', login: admin.login, senha: admin.senha, perfil: admin.perfil });
  return admin;
}

/** Marca o banco como "demonstração completa, versão VERSAO_DEMO" (último passo da semeadura). */
export async function gravarMarcaDemo(banco: Banco): Promise<void> {
  await banco.query('CREATE TABLE demo_preparo (versao int NOT NULL, semeado_em timestamptz NOT NULL DEFAULT now())');
  await banco.query('INSERT INTO demo_preparo (versao) VALUES ($1)', [VERSAO_DEMO]);
}

// ---------------------------------------------------------------- banco pronto (gerado no build)

/**
 * Dados da demonstração já semeados, como JSON (uma lista de linhas por tabela). Gerado no build pelo
 * scripts/gerar-banco.ts (API e Fastify de verdade, no Node) e carregado no navegador por SQL comum, através da
 * aba líder do PGlite: funciona com o site e o sistema abertos ao mesmo tempo, e o "Recomeçar" usa o mesmo caminho.
 */
export interface DadosDemo {
  versao: number;
  geradoEm: string;
  migracoes: string[];
  tabelas: Record<string, unknown[]>;
}

/** Tabelas de negócio (fora: controle de migração e a marca da demonstração). */
async function tabelasDeDados(banco: Banco): Promise<string[]> {
  const linhas = await banco.query<{ nome: string }>(
    `SELECT table_name AS nome FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
        AND table_name NOT IN ('schema_migracao', 'demo_preparo')
      ORDER BY table_name`,
  );
  return linhas.map((l) => l.nome);
}

const ident = (nome: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(nome)) throw new Error(`nome de tabela inesperado: ${nome}`);
  return nome;
};

export async function exportarDados(banco: Banco): Promise<DadosDemo> {
  const tabelas: Record<string, unknown[]> = {};
  for (const t of await tabelasDeDados(banco)) {
    const [l] = await banco.query<{ linhas: unknown[] | null }>(`SELECT json_agg(x) AS linhas FROM ${ident(t)} x`);
    tabelas[t] = l?.linhas ?? [];
  }
  const migracoes = (await banco.query<{ nome: string }>('SELECT nome FROM schema_migracao ORDER BY nome')).map((l) => l.nome);
  return { versao: VERSAO_DEMO, geradoEm: new Date().toISOString(), migracoes, tabelas };
}

/**
 * Zera o banco, aplica as migrações e carrega os dados (uma consulta por tabela). Recusa dados de outra versão
 * ou de outro conjunto de migrações (quem chama cai na semeadura completa).
 */
export async function importarDados(banco: Banco, dados: DadosDemo, migracoes: Migracao[]): Promise<boolean> {
  const nomes = migracoes.map((m) => m.nome).sort();
  if (dados.versao !== VERSAO_DEMO || JSON.stringify(nomes) !== JSON.stringify([...dados.migracoes].sort())) return false;
  if (await temTabelas(banco)) await zerarBanco(banco);
  await aplicarMigracoes(banco, migracoes);
  const existentes = new Set(await tabelasDeDados(banco));
  await banco.transacao(async (tx) => {
    // Sem conferir chave estrangeira durante a carga (a ordem das tabelas não importa); os dados vieram de um banco íntegro.
    await tx.query('SET LOCAL session_replication_role = replica');
    for (const [t, linhas] of Object.entries(dados.tabelas)) {
      if (!existentes.has(t)) continue;
      // Linhas que as migrações já criaram (ex.: config_loja id 1, migração 009) dão lugar às exportadas.
      await tx.query(`DELETE FROM ${ident(t)}`);
      if (linhas.length === 0) continue;
      await tx.query(`INSERT INTO ${ident(t)} SELECT * FROM json_populate_recordset(NULL::${ident(t)}, $1::json)`, [JSON.stringify(linhas)]);
    }
    // Colunas de identidade (ex.: número do pedido do site) continuam depois do maior valor carregado.
    const ids = await tx.query<{ tabela: string; coluna: string }>(
      `SELECT table_name AS tabela, column_name AS coluna FROM information_schema.columns
        WHERE table_schema = 'public' AND is_identity = 'YES'`,
    );
    for (const { tabela, coluna } of ids) {
      await tx.query(
        `SELECT setval(pg_get_serial_sequence('${ident(tabela)}', '${ident(coluna)}'), coalesce(max(${ident(coluna)}), 0) + 1, false) FROM ${ident(tabela)}`,
      );
    }
  });
  await gravarMarcaDemo(banco);
  return true;
}
