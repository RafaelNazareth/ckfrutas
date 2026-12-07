import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ErroHttp, exigir, parametroId, validar } from '../http.ts';
import { iso, num } from '../banco.ts';
import { uuidv7 } from '../util.ts';

const opcional = (max: number) => z.string().trim().max(max).nullable().optional();

const clienteSchema = z.object({
  nome: z.string().trim().min(1).max(120),
  tipo: z.enum(['VAREJO', 'ATACADO']),
  responsavel: opcional(120),
  telefone: opcional(30),
  documento: opcional(20),
  endereco: opcional(300),
  observacao: opcional(1000),
  cicloCobranca: z.enum(['SEMANAL', 'A_VISTA']).optional(),
});

interface LinhaCliente {
  id: string;
  nome: string;
  tipo: string;
  responsavel: string | null;
  telefone: string | null;
  documento: string | null;
  endereco: string | null;
  observacao: string | null;
  ciclo_cobranca: string;
  ativo: boolean;
  criado_em: unknown;
  saldo?: unknown;
}

/**
 * Busca sem acento e sem caixa, igual no PGlite e no PostgreSQL (o PGlite não tem a extensão unaccent):
 * o termo é normalizado em JS e as colunas com translate() + lower() no SQL.
 */
const COM_ACENTO = 'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ';
const SEM_ACENTO = 'aaaaaeeeeiiiiooooouuuucnAAAAAEEEEIIIIOOOOOUUUUCN';
const semAcentoSql = (coluna: string) => `lower(translate(coalesce(${coluna}, ''), '${COM_ACENTO}', '${SEM_ACENTO}'))`;
export function normalizarBusca(texto: string): string {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

const paraJson = (l: LinhaCliente) => ({
  id: l.id,
  nome: l.nome,
  tipo: l.tipo,
  responsavel: l.responsavel,
  telefone: l.telefone,
  documento: l.documento,
  endereco: l.endereco,
  observacao: l.observacao,
  cicloCobranca: l.ciclo_cobranca,
  ativo: l.ativo,
  criadoEm: iso(l.criado_em),
  /** Saldo devedor atual no fiado (positivo = deve). */
  saldoCentavos: num(l.saldo),
});

export async function rotasClientes(app: FastifyInstance): Promise<void> {
  const { banco } = app;

  /**
   * Lista/busca clientes.
   * - `busca`: sem acento e sem caixa, no nome, responsável ou telefone (telefone também só pelos dígitos).
   *   Ordem: nome começando pelo termo → nome contendo o termo → só responsável/telefone; depois por nome.
   * - `incluirInativos=true`: traz todos os inativos.
   * - `comDivida=true`: traz também os inativos que ainda têm saldo devedor (> 0) no fiado.
   * Cada cliente vem com `saldoCentavos` (saldo devedor atual do fiado).
   */
  app.get('/api/clientes', async (req) => {
    exigir(req, 'consulta.fiado');
    const { busca, tipo, incluirInativos, comDivida } = validar(
      z.object({
        busca: z.string().trim().max(60).optional(),
        tipo: z.enum(['VAREJO', 'ATACADO']).optional(),
        incluirInativos: z.enum(['true', 'false']).optional(),
        comDivida: z.enum(['true', 'false']).optional(),
      }),
      req.query,
    );
    const filtros: string[] = [];
    const params: unknown[] = [];
    if (incluirInativos !== 'true') filtros.push(comDivida === 'true' ? '(c.ativo OR coalesce(s.saldo, 0) > 0)' : 'c.ativo');
    if (tipo) {
      params.push(tipo);
      filtros.push(`c.tipo = $${params.length}`);
    }
    let ordem = 'c.nome, c.id';
    const termo = busca ? normalizarBusca(busca) : '';
    if (termo) {
      params.push(termo);
      const t = `$${params.length}`;
      const nome = semAcentoSql('c.nome');
      const casos = [`strpos(${nome}, ${t}) > 0`, `strpos(${semAcentoSql('c.responsavel')}, ${t}) > 0`, `strpos(${semAcentoSql('c.telefone')}, ${t}) > 0`];
      const digitos = termo.replace(/\D/g, '');
      if (digitos.length >= 3) {
        params.push(digitos);
        casos.push(`strpos(regexp_replace(coalesce(c.telefone, ''), '\\D', '', 'g'), $${params.length}) > 0`);
      }
      filtros.push(`(${casos.join(' OR ')})`);
      ordem = `CASE WHEN strpos(${nome}, ${t}) = 1 THEN 0 WHEN strpos(${nome}, ${t}) > 0 THEN 1 ELSE 2 END, ${ordem}`;
    }
    const where = filtros.length ? `WHERE ${filtros.join(' AND ')}` : '';
    const linhas = await banco.query<LinhaCliente>(
      `SELECT c.*, coalesce(s.saldo, 0) AS saldo
         FROM cliente c
         LEFT JOIN (
           SELECT cliente_id,
                  sum(CASE WHEN tipo IN ('PAGAMENTO','ESTORNO_DEBITO') THEN -valor_centavos ELSE valor_centavos END) AS saldo
             FROM lancamento_fiado GROUP BY cliente_id
         ) s ON s.cliente_id = c.id
         ${where}
        ORDER BY ${ordem}`,
      params,
    );
    return linhas.map(paraJson);
  });

  app.get('/api/clientes/:id', async (req) => {
    exigir(req, 'consulta.fiado');
    const { id } = validar(parametroId, req.params);
    const [l] = await banco.query<LinhaCliente>(
      `SELECT c.*,
              (SELECT sum(CASE WHEN tipo IN ('PAGAMENTO','ESTORNO_DEBITO') THEN -valor_centavos ELSE valor_centavos END)
                 FROM lancamento_fiado WHERE cliente_id = c.id) AS saldo
         FROM cliente c WHERE c.id = $1`,
      [id],
    );
    if (!l) throw new ErroHttp(404, 'cliente não encontrado');
    return paraJson(l);
  });

  app.post('/api/clientes', async (req, reply) => {
    exigir(req, 'cliente.editar');
    const d = validar(clienteSchema, req.body);
    const id = uuidv7();
    await banco.query(
      `INSERT INTO cliente (id, nome, tipo, responsavel, telefone, documento, endereco, observacao, ciclo_cobranca)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        d.nome,
        d.tipo,
        d.responsavel ?? null,
        d.telefone ?? null,
        d.documento ?? null,
        d.endereco ?? null,
        d.observacao ?? null,
        d.cicloCobranca ?? (d.tipo === 'ATACADO' ? 'SEMANAL' : 'A_VISTA'),
      ],
    );
    return reply.status(201).send({ id });
  });

  app.patch('/api/clientes/:id', async (req) => {
    exigir(req, 'cliente.editar');
    const { id } = validar(parametroId, req.params);
    const d = validar(clienteSchema.partial().extend({ ativo: z.boolean().optional() }), req.body);
    const mapa: Record<string, string> = {
      nome: 'nome',
      tipo: 'tipo',
      responsavel: 'responsavel',
      telefone: 'telefone',
      documento: 'documento',
      endereco: 'endereco',
      observacao: 'observacao',
      cicloCobranca: 'ciclo_cobranca',
      ativo: 'ativo',
    };
    const sets: string[] = [];
    const params: unknown[] = [id];
    for (const [campo, coluna] of Object.entries(mapa)) {
      const valor = (d as Record<string, unknown>)[campo];
      if (valor === undefined) continue;
      params.push(valor);
      sets.push(`${coluna} = $${params.length}`);
    }
    if (sets.length) {
      const r = await banco.query(`UPDATE cliente SET ${sets.join(', ')} WHERE id = $1 RETURNING id`, params);
      if (!r.length) throw new ErroHttp(404, 'cliente não encontrado');
    }
    return { ok: true };
  });
}
