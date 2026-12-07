/**
 * Servidor da demonstração dentro do navegador: PGlite guardado no aparelho (IndexedDB), compartilhado entre as
 * abas do site e do sistema (PGliteWorker com o MESMO id), + a API real (nucleo.ts).
 */
// PRIMEIRO import: a API usa Buffer no topo de alguns arquivos (fotos.ts).
import './shims/buffer-global.ts';
import { PGliteWorker } from '@electric-sql/pglite/worker';
import type { Banco, Executor, Linha } from '../../../apps/api/src/banco.ts';
import { semeadorFotosDoSite } from './fotos.ts';
import { aplicarMigracoes } from '../../../apps/api/src/banco.ts';
import {
  criarProcessador,
  importarDados,
  ORIGEM_INTERNA,
  prepararBanco,
  versaoGravada,
  zerarBanco,
  VERSAO_DEMO,
  type DadosDemo,
  type Migracao,
  type Processador,
} from './nucleo.ts';

const MIGRACOES: Migracao[] = Object.entries(
  import.meta.glob<string>('../../../apps/api/migracoes/*.sql', { query: '?raw', import: 'default', eager: true }),
).map(([caminho, sql]) => ({ nome: caminho.split('/').pop()!, sql }));

/** Mesmo id e mesmo banco nos dois apps (site e sistema): é isso que os integra. */
const ID_BANCO = 'ck-frutas-demo';
const DATA_DIR = `idb://${ID_BANCO}`;
const TRAVA_PREPARO = 'ck-frutas-demo-preparo';

export interface OpcoesServidor {
  /** Endereço (com barra no fim) da pasta com fotos.json e fotos/ (ex.: https://x.github.io/repo/fotos-demo/). */
  urlFotos: string;
  /** banco-demo.json gerado no build (scripts/gerar-banco.ts). Sem ele (ou de outra versão), semeia aqui mesmo (lento). */
  urlDados: string;
  aoProgresso?: (etapa: string) => void;
}

export interface ServidorDemo extends Processador {
  /** Apaga os dados e semeia de novo (botão "Recomeçar demonstração"). */
  recomecar(aoProgresso?: (etapa: string) => void): Promise<void>;
}

function bancoDoWorker(db: PGliteWorker): Banco {
  const executor = (alvo: { query: PGliteWorker['query'] }): Executor => ({
    async query<T = Linha>(sql: string, params: unknown[] = []) {
      return (await alvo.query<T>(sql, params)).rows;
    },
  });
  return {
    ...executor(db),
    transacao: (fn) => db.transaction((tx) => fn(executor(tx))),
    fechar: () => db.close(),
  };
}

/** Só uma aba prepara/semeia por vez; as outras esperam a trava e encontram o banco pronto. */
function comTrava<T>(fn: () => Promise<T>): Promise<T> {
  if (!globalThis.navigator?.locks) return fn();
  return navigator.locks.request(TRAVA_PREPARO, fn) as Promise<T>;
}

async function baixarDados(url: string): Promise<DadosDemo | null> {
  try {
    // no-cache: depois de um novo deploy, "Recomeçar" pega os dados novos.
    const r = await fetch(url, { cache: 'no-cache' });
    return r.ok ? ((await r.json()) as DadosDemo) : null;
  } catch {
    return null;
  }
}

export async function abrirServidor(o: OpcoesServidor): Promise<ServidorDemo> {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const db = await PGliteWorker.create(worker, { dataDir: DATA_DIR, id: ID_BANCO });
  const banco = bancoDoWorker(db);

  /** Deixa o banco com a demonstração completa. `recomecar`: apaga o que foi feito e volta aos dados de exemplo. */
  const preparar = (aoProgresso: ((e: string) => void) | undefined, recomecar: boolean) =>
    comTrava(async () => {
      if (!recomecar && (await versaoGravada(banco)) === VERSAO_DEMO) {
        await aplicarMigracoes(banco, MIGRACOES);
        return;
      }
      aoProgresso?.('Baixando a loja de exemplo');
      const dados = await baixarDados(o.urlDados);
      if (dados) {
        aoProgresso?.('Guardando no aparelho');
        if (await importarDados(banco, dados, MIGRACOES)) return;
        console.warn('[demo] banco-demo.json de outra versão: semeando no navegador');
      } else {
        console.warn(`[demo] ${o.urlDados} indisponível: semeando no navegador`);
      }
      if (recomecar) await zerarBanco(banco);
      await prepararBanco(banco, {
        migracoes: MIGRACOES,
        semearFotos: semeadorFotosDoSite(o.urlFotos, ORIGEM_INTERNA),
        aoProgresso,
      });
    });

  await preparar(o.aoProgresso, false);
  const processador = await criarProcessador(banco);
  return {
    processar: (r) => processador.processar(r),
    recomecar: (aoProgresso) => preparar(aoProgresso, true),
  };
}
