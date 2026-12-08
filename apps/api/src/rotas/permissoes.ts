import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ACOES, PERFIS, acaoAjustavel, podeComAjustes, pode, validarAjustePermissao, type Acao } from '@frutas/dominio';
import { exigir, validar } from '../http.ts';
import { uuidv7 } from '../util.ts';

/**
 * Matriz de permissões ajustável pela ADMIN (doc 32 item G; Q-020). Só `usuario.gerenciar` (ADMIN).
 * GET devolve cada ação com o padrão do código, se é ajustável e o que vale hoje por perfil.
 * PUT { perfil, acao, permitido: true | false | null } — null volta ao padrão. Cada mudança vai para log_alteracao.
 */
export async function rotasPermissoes(app: FastifyInstance): Promise<void> {
  const { banco, permissoes } = app;

  app.get('/api/permissoes', async (req) => {
    exigir(req, 'usuario.gerenciar');
    const acoes = (Object.keys(ACOES) as Acao[]).map((acao) => ({
      acao,
      descricao: ACOES[acao].descricao,
      ajustavel: acaoAjustavel(acao),
      padrao: Object.fromEntries(PERFIS.map((p) => [p, pode(p, acao)])),
      efetivo: Object.fromEntries(PERFIS.map((p) => [p, podeComAjustes(permissoes.ajustes, p, acao)])),
    }));
    return { acoes };
  });

  app.put('/api/permissoes', async (req) => {
    const usuario = exigir(req, 'usuario.gerenciar');
    const d = validar(
      z.object({ perfil: z.string(), acao: z.string(), permitido: z.boolean().nullable() }),
      req.body,
    );
    const acao = validarAjustePermissao(d.perfil, d.acao);
    await banco.transacao(async (tx) => {
      const [antes] = await tx.query<{ permitido: boolean }>(
        'SELECT permitido FROM permissao_ajuste WHERE perfil = $1 AND acao = $2 FOR UPDATE',
        [d.perfil, acao],
      );
      if (d.permitido === null) {
        await tx.query('DELETE FROM permissao_ajuste WHERE perfil = $1 AND acao = $2', [d.perfil, acao]);
      } else {
        await tx.query(
          `INSERT INTO permissao_ajuste (perfil, acao, permitido, atualizado_por) VALUES ($1, $2, $3, $4)
           ON CONFLICT (perfil, acao) DO UPDATE SET permitido = $3, atualizado_em = now(), atualizado_por = $4`,
          [d.perfil, acao, d.permitido, usuario.id],
        );
      }
      await tx.query(
        `INSERT INTO log_alteracao (id, entidade, entidade_id, campo, valor_anterior, valor_novo, usuario_id)
         VALUES ($1, 'permissao', $2, $3, $4, $5, $2)`,
        [uuidv7(), usuario.id, `${d.perfil}:${acao}`, antes ? String(antes.permitido) : 'padrão', d.permitido === null ? 'padrão' : String(d.permitido)],
      );
    });
    await permissoes.carregar(banco);
    return { perfil: d.perfil, acao, efetivo: podeComAjustes(permissoes.ajustes, d.perfil as 'OPERADOR', acao) };
  });
}
