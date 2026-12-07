import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ErroHttp, exigir, validar } from '../http.ts';
import { LimiteLogin } from '../limiteLogin.ts';
import { conferirSenha, gerarToken, hashToken } from '../util.ts';

const DURACAO_SESSAO_DIAS = 7;

export async function rotasAuth(app: FastifyInstance): Promise<void> {
  const { banco } = app;
  const limite = new LimiteLogin();

  app.post('/api/auth/login', async (req, reply) => {
    const { login, senha } = validar(
      z.object({ login: z.string().trim().min(1), senha: z.string().min(1) }),
      req.body,
    );
    const ate = limite.bloqueadoAte(login, req.ip);
    if (ate) {
      const minutos = Math.max(1, Math.ceil((ate - Date.now()) / 60_000));
      reply.header('retry-after', String(minutos * 60));
      throw new ErroHttp(429, `Muitas tentativas de senha errada. Tente de novo em ${minutos} min.`);
    }
    const [u] = await banco.query<{ id: string; nome: string; login: string; perfil: string; hash_senha: string }>(
      'SELECT id, nome, login, perfil, hash_senha FROM usuario WHERE login = $1 AND ativo',
      [login.toLowerCase()],
    );
    // Mesma mensagem para login inexistente e senha errada.
    if (!u || !(await conferirSenha(senha, u.hash_senha))) {
      limite.falhou(login, req.ip);
      throw new ErroHttp(401, 'login ou senha inválidos');
    }
    limite.acertou(login);
    const token = gerarToken();
    await banco.query(
      `INSERT INTO sessao (hash_token, usuario_id, expira_em) VALUES ($1, $2, now() + make_interval(days => $3))`,
      [hashToken(token), u.id, DURACAO_SESSAO_DIAS],
    );
    return { token, usuario: { id: u.id, nome: u.nome, login: u.login, perfil: u.perfil } };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : '';
    if (token) await banco.query('DELETE FROM sessao WHERE hash_token = $1', [hashToken(token)]);
    return reply.status(204).send();
  });

  app.get('/api/auth/eu', async (req) => {
    const u = exigir(req, 'consulta.catalogo');
    return { usuario: u };
  });
}
