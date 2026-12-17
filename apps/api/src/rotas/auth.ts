import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { acoesPermitidas, type Perfil } from '@frutas/dominio';
import { ErroHttp, exigir, validar } from '../http.ts';
import { LimiteLogin } from '../limiteLogin.ts';
import { conferirSenha, gerarHashSenha, gerarToken, hashToken } from '../util.ts';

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
    limite.acertou(login, req.ip);
    const token = gerarToken();
    await banco.query(
      `INSERT INTO sessao (hash_token, usuario_id, expira_em) VALUES ($1, $2, now() + make_interval(days => $3))`,
      [hashToken(token), u.id, DURACAO_SESSAO_DIAS],
    );
    const permissoes = acoesPermitidas(app.permissoes.ajustes, u.perfil as Perfil);
    return { token, usuario: { id: u.id, nome: u.nome, login: u.login, perfil: u.perfil, permissoes } };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : '';
    if (token) await banco.query('DELETE FROM sessao WHERE hash_token = $1', [hashToken(token)]);
    return reply.status(204).send();
  });

  app.get('/api/auth/eu', async (req) => {
    const u = exigir(req, 'consulta.catalogo');
    // Permissões efetivas (matriz + ajustes da ADMIN): a tela esconde o que o perfil não pode.
    return { usuario: { ...u, permissoes: acoesPermitidas(app.permissoes.ajustes, u.perfil) } };
  });

  /** Troca da PRÓPRIA senha (doc 32 item C): exige a atual; derruba as outras sessões, mantém a atual. */
  app.post('/api/auth/senha', async (req) => {
    const u = exigir(req, 'consulta.catalogo');
    const { senhaAtual, novaSenha } = validar(
      z.object({
        senhaAtual: z.string().min(1),
        novaSenha: z.string().min(8, 'a nova senha deve ter pelo menos 8 caracteres').max(200),
      }),
      req.body,
    );
    // Mesmo freio do login (por login + IP): quem pegou uma sessão aberta não fica chutando a senha atual.
    const ate = limite.bloqueadoAte(u.login, req.ip);
    if (ate) {
      const minutos = Math.max(1, Math.ceil((ate - Date.now()) / 60_000));
      throw new ErroHttp(429, `Muitas tentativas de senha errada. Tente de novo em ${minutos} min.`);
    }
    const [l] = await banco.query<{ hash_senha: string }>('SELECT hash_senha FROM usuario WHERE id = $1', [u.id]);
    if (!l || !(await conferirSenha(senhaAtual, l.hash_senha))) {
      limite.falhou(u.login, req.ip);
      throw new ErroHttp(400, 'a senha atual não confere');
    }
    limite.acertou(u.login, req.ip);
    const tokenAtual = hashToken(req.headers.authorization!.slice(7).trim());
    await banco.transacao(async (tx) => {
      await tx.query('UPDATE usuario SET hash_senha = $2 WHERE id = $1', [u.id, await gerarHashSenha(novaSenha)]);
      await tx.query('DELETE FROM sessao WHERE usuario_id = $1 AND hash_token <> $2', [u.id, tokenAtual]);
    });
    return { ok: true };
  });
}
