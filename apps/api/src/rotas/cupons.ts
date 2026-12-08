import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { validarNovoCupom } from '@frutas/dominio';
import { num } from '../banco.ts';
import { codigoPg } from '../errosBanco.ts';
import { ErroHttp, exigir, parametroId, validar } from '../http.ts';
import { uuidv7 } from '../util.ts';

/**
 * Cupons de desconto do site (doc 32 item K; migração 015). Só `cupom.gerenciar` (ADMIN, provisório).
 * Nada é apagado: desativar. Uso = pedidos com o cupom que não expiraram nem foram cancelados.
 */
const data = z.iso.date().nullable();

export async function rotasCupons(app: FastifyInstance): Promise<void> {
  const { banco } = app;

  app.get('/api/cupons', async (req) => {
    exigir(req, 'cupom.gerenciar');
    const linhas = await banco.query<Record<string, unknown>>(
      `SELECT c.id, c.codigo, c.descricao, c.tipo, c.valor, c.pedido_minimo_centavos, c.valido_de::text AS valido_de,
              c.valido_ate::text AS valido_ate, c.limite_usos, c.ativo, c.criado_em,
              (SELECT count(*)::int FROM pedido_online p WHERE p.cupom_id = c.id AND p.status NOT IN ('EXPIRADO','CANCELADO')) AS usos,
              (SELECT coalesce(sum(p.desconto_centavos), 0) FROM pedido_online p WHERE p.cupom_id = c.id AND p.pago_em IS NOT NULL AND p.status <> 'CANCELADO') AS desconto_dado
         FROM cupom c ORDER BY c.ativo DESC, c.criado_em DESC`,
    );
    return {
      cupons: linhas.map((l) => ({
        id: l.id,
        codigo: l.codigo,
        descricao: l.descricao,
        tipo: l.tipo,
        valor: num(l.valor),
        pedidoMinimoCentavos: num(l.pedido_minimo_centavos),
        validoDe: l.valido_de,
        validoAte: l.valido_ate,
        limiteUsos: l.limite_usos,
        ativo: l.ativo,
        usos: num(l.usos),
        descontoDadoCentavos: num(l.desconto_dado),
      })),
    };
  });

  app.post('/api/cupons', async (req, reply) => {
    const u = exigir(req, 'cupom.gerenciar');
    const d = validar(
      z.object({
        codigo: z.string().max(40),
        descricao: z.string().trim().max(200).nullable().optional(),
        tipo: z.enum(['PERCENTUAL', 'VALOR']),
        valor: z.number().int(),
        pedidoMinimoCentavos: z.number().int().default(0),
        validoDe: data.default(null),
        validoAte: data.default(null),
        limiteUsos: z.number().int().nullable().default(null),
      }),
      req.body,
    );
    const c = validarNovoCupom({ ...d, ativo: true });
    const id = uuidv7();
    try {
      await banco.query(
        `INSERT INTO cupom (id, codigo, descricao, tipo, valor, pedido_minimo_centavos, valido_de, valido_ate, limite_usos, criado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [id, c.codigo, d.descricao?.trim() || null, c.tipo, c.valor, c.pedidoMinimoCentavos, c.validoDe, c.validoAte, c.limiteUsos, u.id],
      );
    } catch (erro) {
      if (codigoPg(erro) === '23505') throw new ErroHttp(409, `já existe um cupom ${c.codigo}`);
      throw erro;
    }
    return reply.status(201).send({ id, codigo: c.codigo });
  });

  app.post('/api/cupons/:id/ativo', async (req) => {
    exigir(req, 'cupom.gerenciar');
    const { id } = validar(parametroId, req.params);
    const { ativo } = validar(z.object({ ativo: z.boolean() }), req.body);
    const r = await banco.query<{ id: string }>('UPDATE cupom SET ativo = $2 WHERE id = $1 RETURNING id', [id, ativo]);
    if (r.length === 0) throw new ErroHttp(404, 'cupom não encontrado');
    return { ok: true };
  });
}
