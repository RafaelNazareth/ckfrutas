import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERFIS } from '@frutas/dominio';
import { ErroHttp, exigir, parametroId, validar } from '../http.ts';
import type { Executor } from '../banco.ts';
import { gerarHashSenha, uuidv7 } from '../util.ts';

const loginSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,40}$/, 'login: 3 a 40 caracteres (letras, números, ponto, hífen)');
const senhaSchema = z.string().min(8, 'a senha deve ter pelo menos 8 caracteres').max(200);

export async function criarUsuario(
  db: Executor,
  dados: { nome: string; login: string; senha: string; perfil: (typeof PERFIS)[number] },
): Promise<string> {
  const id = uuidv7();
  await db.query('INSERT INTO usuario (id, nome, login, hash_senha, perfil) VALUES ($1, $2, $3, $4, $5)', [
    id,
    dados.nome,
    dados.login.toLowerCase(),
    await gerarHashSenha(dados.senha),
    dados.perfil,
  ]);
  return id;
}

export async function rotasUsuarios(app: FastifyInstance): Promise<void> {
  const { banco } = app;

  app.get('/api/usuarios', async (req) => {
    exigir(req, 'usuario.gerenciar');
    return banco.query(
      'SELECT id, nome, login, perfil, ativo, criado_em AS "criadoEm" FROM usuario ORDER BY nome',
    );
  });

  app.post('/api/usuarios', async (req, reply) => {
    exigir(req, 'usuario.gerenciar');
    const dados = validar(
      z.object({ nome: z.string().trim().min(1).max(100), login: loginSchema, senha: senhaSchema, perfil: z.enum(PERFIS) }),
      req.body,
    );
    const id = await criarUsuario(banco, dados);
    return reply.status(201).send({ id });
  });

  app.patch('/api/usuarios/:id', async (req) => {
    const eu = exigir(req, 'usuario.gerenciar');
    const { id } = validar(parametroId, req.params);
    const dados = validar(
      z.object({
        nome: z.string().trim().min(1).max(100).optional(),
        perfil: z.enum(PERFIS).optional(),
        ativo: z.boolean().optional(),
        senha: senhaSchema.optional(),
      }),
      req.body,
    );
    return banco.transacao(async (tx) => {
      const [atual] = await tx.query<{ perfil: string; ativo: boolean }>(
        'SELECT perfil, ativo FROM usuario WHERE id = $1 FOR UPDATE',
        [id],
      );
      if (!atual) throw new ErroHttp(404, 'usuário não encontrado');
      const perdeAdmin =
        atual.perfil === 'ADMIN' && atual.ativo && (dados.ativo === false || (dados.perfil && dados.perfil !== 'ADMIN'));
      if (perdeAdmin) {
        if (id === eu.id) throw new ErroHttp(400, 'você não pode remover o seu próprio acesso de administrador');
        const [{ total } = { total: 0 }] = await tx.query<{ total: number }>(
          "SELECT count(*)::int AS total FROM usuario WHERE perfil = 'ADMIN' AND ativo",
        );
        if (total <= 1) throw new ErroHttp(400, 'precisa existir pelo menos um administrador ativo');
      }
      await tx.query(
        `UPDATE usuario SET nome = coalesce($2, nome), perfil = coalesce($3, perfil), ativo = coalesce($4, ativo),
                hash_senha = coalesce($5, hash_senha) WHERE id = $1`,
        [id, dados.nome ?? null, dados.perfil ?? null, dados.ativo ?? null, dados.senha ? await gerarHashSenha(dados.senha) : null],
      );
      if (dados.ativo === false || dados.senha) await tx.query('DELETE FROM sessao WHERE usuario_id = $1', [id]);
      return { ok: true };
    });
  });
}
