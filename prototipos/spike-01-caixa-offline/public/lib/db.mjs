// IndexedDB do caixa: cache do catálogo + fila de operações (outbox).
import { ESTADO } from './outbox.mjs';

const NOME = 'caixa-spike';
const VERSAO = 1;

export function abrirBanco() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(NOME, VERSAO);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('meta');
      db.createObjectStore('produtos', { keyPath: 'id' });
      db.createObjectStore('codigos');                       // codigo -> produto_id
      db.createObjectStore('saldos', { keyPath: 'produto_id' });
      const outbox = db.createObjectStore('outbox', { keyPath: 'id' });
      outbox.createIndex('estado_sequencia', ['estado', 'sequencia']);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function concluir(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transação abortada'));
  });
}

function pedir(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function lerMeta(db, chave) {
  return pedir(db.transaction('meta').objectStore('meta').get(chave));
}

export async function gravarMeta(db, chave, valor) {
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').put(valor, chave);
  return concluir(tx);
}

export async function todos(db, store) {
  return pedir(db.transaction(store).objectStore(store).getAll());
}

export async function produtoPorCodigo(db, codigo) {
  const id = await pedir(db.transaction('codigos').objectStore('codigos').get(codigo));
  return id ? pedir(db.transaction('produtos').objectStore('produtos').get(id)) : undefined;
}

// Aplica um lote de mudanças do pull e grava o novo cursor na MESMA transação.
export async function aplicarMudancas(db, mudancas, cursor) {
  const tx = db.transaction(['produtos', 'codigos', 'saldos', 'meta'], 'readwrite');
  for (const m of mudancas) {
    if (m.tipo === 'PRODUTO') {
      tx.objectStore('produtos').put(m.dados);
      for (const c of m.dados.codigos) tx.objectStore('codigos').put(m.dados.id, c);
      if (m.dados.codigo_balanca) tx.objectStore('codigos').put(m.dados.id, `balanca:${m.dados.codigo_balanca}`);
    } else if (m.tipo === 'SALDO') {
      tx.objectStore('saldos').put(m.dados);
    }
  }
  tx.objectStore('meta').put(cursor, 'cursor');
  return concluir(tx);
}

// Implementa a interface de storage esperada por criarOutbox.
export function storageIndexedDb(db) {
  return {
    async adicionar(op) {
      // Sequência e operação gravadas juntas: não há como ter uma sem a outra.
      const tx = db.transaction(['outbox', 'meta'], 'readwrite');
      const meta = tx.objectStore('meta');
      const atual = (await pedir(meta.get('sequencia'))) ?? 0;
      const comSeq = { ...op, sequencia: atual + 1 };
      meta.put(comSeq.sequencia, 'sequencia');
      tx.objectStore('outbox').add(comSeq);
      await concluir(tx);
      return comSeq;
    },
    async listar(estado, limite = Infinity) {
      const faixa = IDBKeyRange.bound([estado, 0], [estado, Infinity]);
      const req = db.transaction('outbox').objectStore('outbox').index('estado_sequencia').getAll(faixa, limite === Infinity ? undefined : limite);
      return pedir(req);
    },
    async atualizar(id, alteracoes) {
      const tx = db.transaction('outbox', 'readwrite');
      const store = tx.objectStore('outbox');
      const op = await pedir(store.get(id));
      store.put({ ...op, ...alteracoes });
      return concluir(tx);
    },
    async voltarEnviandoParaPendente() {
      for (const op of await this.listar(ESTADO.ENVIANDO)) await this.atualizar(op.id, { estado: ESTADO.PENDENTE });
    },
    async contar() {
      const c = { PENDENTE: 0, ENVIANDO: 0, CONFIRMADA: 0, ERRO: 0 };
      for (const op of await todos(db, 'outbox')) c[op.estado]++;
      return c;
    },
  };
}
