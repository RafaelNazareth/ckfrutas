import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  dataLocal,
  gerarExtratoSemanal,
  TIPOS_LANCAMENTO,
  type Acao,
  type LancamentoFiado,
  type TipoLancamento,
} from '@frutas/dominio';
import { ErroHttp, exigir, instanteOpcional, parametroId, validar } from '../http.ts';
import { iso, num, type Executor } from '../banco.ts';
import { uuidv7 } from '../util.ts';

/** Permissão necessária por tipo de lançamento. */
const PERMISSAO_POR_TIPO: Record<TipoLancamento, Acao> = {
  SALDO_INICIAL: 'fiado.saldo_inicial',
  DEBITO: 'atacado.lancar_entrega',
  PAGAMENTO: 'fiado.receber_pagamento',
  ESTORNO_PAGAMENTO: 'fiado.estornar',
  ESTORNO_DEBITO: 'fiado.estornar',
};

/** O que cada estorno pode estornar. */
const ESTORNAVEL: Partial<Record<TipoLancamento, TipoLancamento[]>> = {
  ESTORNO_PAGAMENTO: ['PAGAMENTO'],
  ESTORNO_DEBITO: ['DEBITO', 'SALDO_INICIAL'],
};

interface LinhaLancamento {
  id: string;
  cliente_id: string;
  tipo: TipoLancamento;
  valor_centavos: unknown;
  descricao: string | null;
  forma_pagamento: string | null;
  estorna_id: string | null;
  usuario_nome: string;
  ocorrido_em: unknown;
}

function paraDominio(l: LinhaLancamento): LancamentoFiado & {
  formaPagamento: string | null;
  estornaId: string | null;
  usuarioNome: string;
} {
  return {
    id: l.id,
    clienteId: l.cliente_id,
    tipo: l.tipo,
    valor: num(l.valor_centavos),
    descricao: l.descricao ?? undefined,
    formaPagamento: l.forma_pagamento,
    estornaId: l.estorna_id,
    usuarioNome: l.usuario_nome,
    ocorridoEm: iso(l.ocorrido_em),
  };
}

async function lancamentosDoCliente(db: Executor, clienteId: string) {
  const linhas = await db.query<LinhaLancamento>(
    `SELECT l.*, u.nome AS usuario_nome FROM lancamento_fiado l JOIN usuario u ON u.id = l.usuario_id
      WHERE l.cliente_id = $1 ORDER BY l.ocorrido_em, l.id`,
    [clienteId],
  );
  return linhas.map(paraDominio);
}

async function exigirCliente(db: Executor, id: string): Promise<{ id: string; nome: string; tipo: string }> {
  const [c] = await db.query<{ id: string; nome: string; tipo: string }>(
    'SELECT id, nome, tipo FROM cliente WHERE id = $1',
    [id],
  );
  if (!c) throw new ErroHttp(404, 'cliente não encontrado');
  return c;
}

/** Saldo devedor do cliente (débitos − pagamentos). Também usado em rotas/relatorios.ts. */
export const SQL_SALDO = `sum(CASE WHEN l.tipo IN ('PAGAMENTO','ESTORNO_DEBITO') THEN -l.valor_centavos ELSE l.valor_centavos END)`;

export async function rotasFiado(app: FastifyInstance): Promise<void> {
  const { banco } = app;

  /** Lançar no fiado: saldo inicial (caderno), entrega (débito), pagamento, estornos. */
  app.post('/api/clientes/:id/lancamentos', async (req, reply) => {
    const { id: clienteId } = validar(parametroId, req.params);
    const d = validar(
      z.object({
        tipo: z.enum(TIPOS_LANCAMENTO),
        valorCentavos: z.number().int().positive().max(100_000_000_00),
        descricao: z.string().trim().max(500).optional(),
        formaPagamento: z.string().trim().max(40).optional(),
        ocorridoEm: instanteOpcional,
        estornaId: z.uuid().optional(),
      }),
      req.body,
    );
    const usuario = exigir(req, PERMISSAO_POR_TIPO[d.tipo]);
    const id = uuidv7();
    await banco.transacao(async (tx) => {
      await exigirCliente(tx, clienteId);
      if (d.tipo === 'SALDO_INICIAL') {
        // Um saldo inicial (dívida do caderno) por cliente: importar a planilha duas vezes não pode dobrar a dívida.
        // Para corrigir: estorne o antigo por inteiro (ESTORNO_DEBITO) e lance o valor certo.
        await tx.query('SELECT id FROM cliente WHERE id = $1 FOR UPDATE', [clienteId]); // dois envios ao mesmo tempo: um espera o outro
        const [{ vivo = 0 } = {}] = await tx.query<{ vivo: unknown }>(
          `SELECT coalesce(sum(s.valor_centavos - coalesce((SELECT sum(e.valor_centavos) FROM lancamento_fiado e WHERE e.estorna_id = s.id), 0)), 0) AS vivo
             FROM lancamento_fiado s WHERE s.cliente_id = $1 AND s.tipo = 'SALDO_INICIAL'`,
          [clienteId],
        );
        if (num(vivo) > 0) {
          throw new ErroHttp(400, 'este cliente já tem saldo inicial; para corrigir, estorne o saldo inicial antigo e lance o valor certo');
        }
      }
      const tiposEstornaveis = ESTORNAVEL[d.tipo];
      if (tiposEstornaveis) {
        if (!d.estornaId) throw new ErroHttp(400, 'informe qual lançamento está sendo estornado (estornaId)');
        const [original] = await tx.query<{ tipo: TipoLancamento; valor_centavos: unknown; cliente_id: string }>(
          'SELECT tipo, valor_centavos, cliente_id FROM lancamento_fiado WHERE id = $1 FOR UPDATE',
          [d.estornaId],
        );
        if (!original || original.cliente_id !== clienteId) throw new ErroHttp(404, 'lançamento original não encontrado');
        if (!tiposEstornaveis.includes(original.tipo)) {
          throw new ErroHttp(400, `${d.tipo} não pode estornar um lançamento do tipo ${original.tipo}`);
        }
        const [{ ja = 0 } = {}] = await tx.query<{ ja: unknown }>(
          'SELECT coalesce(sum(valor_centavos), 0) AS ja FROM lancamento_fiado WHERE estorna_id = $1',
          [d.estornaId],
        );
        if (num(ja) + d.valorCentavos > num(original.valor_centavos)) {
          throw new ErroHttp(400, 'o estorno ultrapassa o valor do lançamento original');
        }
      } else if (d.estornaId) {
        throw new ErroHttp(400, 'estornaId só vale para estornos');
      }
      await tx.query(
        `INSERT INTO lancamento_fiado (id, cliente_id, tipo, valor_centavos, descricao, forma_pagamento, estorna_id, usuario_id, ocorrido_em)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, coalesce($9::timestamptz, now()))`,
        [
          id,
          clienteId,
          d.tipo,
          d.valorCentavos,
          d.descricao ?? null,
          d.formaPagamento ?? null,
          d.estornaId ?? null,
          usuario.id,
          d.ocorridoEm ?? null,
        ],
      );
    });
    return reply.status(201).send({ id });
  });

  app.get('/api/clientes/:id/lancamentos', async (req) => {
    exigir(req, 'consulta.fiado');
    const { id } = validar(parametroId, req.params);
    await exigirCliente(banco, id);
    return lancamentosDoCliente(banco, id);
  });

  /** Extrato semanal (ter–dom, fechado na segunda) que contém a data informada (padrão: hoje). */
  app.get('/api/clientes/:id/extrato', async (req) => {
    exigir(req, 'consulta.fiado');
    const { id } = validar(parametroId, req.params);
    const { data } = validar(z.object({ data: z.iso.date().optional() }), req.query);
    const cliente = await exigirCliente(banco, id);
    const lancamentos = await lancamentosDoCliente(banco, id);
    const extrato = gerarExtratoSemanal(id, lancamentos, data ?? dataLocal(new Date()));
    return { cliente, ...extrato };
  });

  /** Quem deve quanto (saldo atual de todos os clientes com saldo ≠ 0). */
  app.get('/api/fiado/saldos', async (req) => {
    exigir(req, 'consulta.fiado');
    const linhas = await banco.query<{ id: string; nome: string; tipo: string; saldo: unknown; ultimo: unknown }>(
      `SELECT c.id, c.nome, c.tipo, ${SQL_SALDO} AS saldo, max(l.ocorrido_em) AS ultimo
         FROM cliente c JOIN lancamento_fiado l ON l.cliente_id = c.id
        GROUP BY c.id, c.nome, c.tipo
       HAVING ${SQL_SALDO} <> 0
        ORDER BY saldo DESC`,
    );
    return linhas.map((l) => ({
      clienteId: l.id,
      nome: l.nome,
      tipo: l.tipo,
      saldoCentavos: num(l.saldo),
      ultimoLancamentoEm: iso(l.ultimo),
    }));
  });
}
