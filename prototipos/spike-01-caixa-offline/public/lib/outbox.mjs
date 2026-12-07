// Fila de operações do caixa (doc 11). Independe do armazenamento e do transporte,
// para rodar igual no navegador (IndexedDB + fetch) e nos testes do Node (memória + falso).
import { uuidv7 } from './ids.mjs';

export const ESTADO = Object.freeze({
  PENDENTE: 'PENDENTE',
  ENVIANDO: 'ENVIANDO',
  CONFIRMADA: 'CONFIRMADA',
  ERRO: 'ERRO',
});

export class ErroRede extends Error {}
export class ErroValidacao extends Error {}

/**
 * storage: {
 *   adicionar(opSemSequencia) -> op  (atribui a sequência na mesma transação)
 *   listar(estado, limite) -> op[] em ordem de sequência
 *   atualizar(id, alteracoes)
 *   voltarEnviandoParaPendente()
 *   contar() -> { PENDENTE, ENVIANDO, CONFIRMADA, ERRO }
 * }
 * transporte: { push(dispositivoId, ops) -> { resultados } }
 */
export function criarOutbox({ storage, transporte, dispositivoId, tamanhoLote = 50, agora = () => new Date() }) {
  let sincronizando = null;
  let iniciado = false;

  async function registrar(tipo, payload, usuarioId = 'spike') {
    return storage.adicionar({
      id: uuidv7(),
      dispositivo_id: dispositivoId,
      tipo,
      versao_schema: 1,
      ocorrido_em: agora().toISOString(),
      usuario_id: usuarioId,
      payload,
      estado: ESTADO.PENDENTE,
      tentativas: 0,
    });
  }

  async function executar() {
    if (!iniciado) {
      // Se o app fechou no meio de um envio, reenviar é seguro: o servidor é idempotente.
      await storage.voltarEnviandoParaPendente();
      iniciado = true;
    }
    const resumo = { enviadas: 0, confirmadas: 0, erros: 0, conflitos: [] };
    for (;;) {
      const lote = await storage.listar(ESTADO.PENDENTE, tamanhoLote);
      if (lote.length === 0) return resumo;
      for (const op of lote) await storage.atualizar(op.id, { estado: ESTADO.ENVIANDO });

      let resposta;
      try {
        resposta = await transporte.push(dispositivoId, lote.map(paraEnvio));
      } catch (erro) {
        for (const op of lote) {
          await storage.atualizar(op.id, { estado: ESTADO.PENDENTE, tentativas: op.tentativas + 1 });
        }
        throw erro;
      }

      resumo.enviadas += lote.length;
      const porId = new Map(resposta.resultados.map((r) => [r.id, r]));
      for (const op of lote) {
        const r = porId.get(op.id);
        if (!r) {
          await storage.atualizar(op.id, { estado: ESTADO.PENDENTE });
        } else if (r.status === 'APLICADA' || r.status === 'JA_APLICADA') {
          await storage.atualizar(op.id, { estado: ESTADO.CONFIRMADA, confirmada_em: agora().toISOString() });
          resumo.confirmadas++;
          resumo.conflitos.push(...(r.conflitos ?? []));
        } else {
          await storage.atualizar(op.id, { estado: ESTADO.ERRO, motivo: r.motivo ?? 'rejeitada' });
          resumo.erros++;
        }
      }
    }
  }

  // Exclusão mútua dentro da mesma página; entre abas o app usa a Web Locks API.
  function sincronizar() {
    if (!sincronizando) sincronizando = executar().finally(() => { sincronizando = null; });
    return sincronizando;
  }

  return { registrar, sincronizar, contar: () => storage.contar() };
}

function paraEnvio(op) {
  const { estado, tentativas, motivo, confirmada_em, ...resto } = op;
  return resto;
}

export function esperaExponencial(tentativa, baseMs = 2000, maxMs = 60000) {
  return Math.min(maxMs, baseMs * 2 ** Math.max(0, tentativa));
}

export function criarStorageMemoria() {
  const ops = new Map();
  let sequencia = 0;
  return {
    async adicionar(op) {
      const comSeq = { ...op, sequencia: ++sequencia };
      ops.set(comSeq.id, comSeq);
      return structuredClone(comSeq);
    },
    async listar(estado, limite = Infinity) {
      return [...ops.values()].filter((o) => o.estado === estado)
        .sort((a, b) => a.sequencia - b.sequencia).slice(0, limite).map((o) => structuredClone(o));
    },
    async atualizar(id, alteracoes) {
      ops.set(id, { ...ops.get(id), ...alteracoes });
    },
    async voltarEnviandoParaPendente() {
      for (const o of ops.values()) if (o.estado === ESTADO.ENVIANDO) o.estado = ESTADO.PENDENTE;
    },
    async contar() {
      const c = { PENDENTE: 0, ENVIANDO: 0, CONFIRMADA: 0, ERRO: 0 };
      for (const o of ops.values()) c[o.estado]++;
      return c;
    },
    _todas: () => [...ops.values()],
  };
}

export function criarTransporteHttp(baseUrl = '') {
  async function chamar(caminho, opcoes) {
    let res;
    try {
      res = await fetch(baseUrl + caminho, opcoes);
    } catch (e) {
      throw new ErroRede(`sem conexão: ${e.message}`);
    }
    if (res.status >= 500) throw new ErroRede(`servidor indisponível (${res.status})`);
    if (!res.ok) throw new ErroValidacao(`requisição recusada (${res.status})`);
    return res.json();
  }
  return {
    push: (dispositivoId, operacoes) => chamar('/api/sync/push', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dispositivo_id: dispositivoId, operacoes }),
    }),
    pull: (cursor) => chamar(`/api/sync/pull?cursor=${cursor}`),
  };
}
