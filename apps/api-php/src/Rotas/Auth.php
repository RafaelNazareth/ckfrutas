<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Dominio\Permissoes;
use Frutas\Nucleo\App;
use Frutas\Nucleo\ErroHttp;
use Frutas\Nucleo\Limites;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\Resposta;
use Frutas\Nucleo\Util;
use Frutas\Nucleo\V;

/** Login, sessão, troca da própria senha e saúde (apps/api/src/rotas/auth.ts + /api/saude do app.ts). */
final class Auth
{
    private const DURACAO_SESSAO_DIAS = 7;

    public static function registrar(App $app): void
    {
        $app->get('/api/saude', static function (Req $req) use ($app) {
            try {
                $req->banco->query('SELECT 1');
                return ['ok' => true, 'banco' => true];
            } catch (\Throwable $e) {
                $app->log('saúde: banco não respondeu', $e);
                return Resposta::json(['ok' => false, 'banco' => false], 503);
            }
        });

        $app->post('/api/auth/login', static function (Req $req) {
            $d = V::validar(V::object(['login' => V::string()->trim()->min(1)->max(100), 'senha' => V::string()->min(1)->max(1000)]), $req->corpo);
            $limites = new Limites($req->banco);
            // Bloqueio só do par (login, IP) e do IP: um anônimo não tranca mais a conta de outra pessoa (auth-02/infra-02).
            $ate = $limites->loginBloqueadoAte($d['login'], $req->ip);
            if ($ate !== null) {
                $minutos = max(1, (int) ceil(($ate - time()) / 60));
                throw new ErroHttp(429, "Muitas tentativas de senha errada. Tente de novo em {$minutos} min.", null, ['retry-after' => (string) ($minutos * 60)]);
            }
            $limites->atrasarSeAlvo($d['login']);
            $u = $req->banco->uma(
                'SELECT id, nome, login, perfil, hash_senha FROM usuario WHERE login = ? AND ativo = 1',
                [mb_strtolower($d['login'], 'UTF-8')],
            );
            // Mesma mensagem E o mesmo tempo (um bcrypt) para login inexistente e senha errada (auth-01).
            if ($u === null) {
                Util::gastarTempoDeSenha($d['senha']);
            }
            if ($u === null || !Util::conferirSenha($d['senha'], $u['hash_senha'])) {
                $limites->loginFalhou($d['login'], $req->ip);
                throw new ErroHttp(401, 'login ou senha inválidos');
            }
            $limites->loginAcertou($d['login'], $req->ip);
            $token = Util::gerarToken();
            $req->banco->executar(
                'INSERT INTO sessao (hash_token, usuario_id, expira_em) VALUES (?, ?, NOW(3) + INTERVAL ? DAY)',
                [Util::hashToken($token), $u['id'], self::DURACAO_SESSAO_DIAS],
            );
            $ajustes = App::carregarAjustes($req->banco);
            return [
                'token' => $token,
                'usuario' => [
                    'id' => $u['id'], 'nome' => $u['nome'], 'login' => $u['login'], 'perfil' => $u['perfil'],
                    'permissoes' => Permissoes::acoesPermitidas($ajustes, $u['perfil']),
                ],
            ];
        });

        $app->post('/api/auth/logout', static function (Req $req) {
            $token = $req->token();
            if ($token !== '') {
                $req->banco->executar('DELETE FROM sessao WHERE hash_token = ?', [Util::hashToken($token)]);
            }
            return Resposta::vazia(204);
        });

        $app->get('/api/auth/eu', static function (Req $req) {
            $u = $req->exigir('consulta.catalogo');
            return ['usuario' => $u + ['permissoes' => Permissoes::acoesPermitidas($req->ajustes, $u['perfil'])]];
        });

        /** Troca da PRÓPRIA senha: exige a atual; derruba as outras sessões, mantém a atual. */
        $app->post('/api/auth/senha', static function (Req $req) {
            $u = $req->exigir('consulta.catalogo');
            $d = V::validar(V::object([
                'senhaAtual' => V::string()->min(1),
                'novaSenha' => V::string()->min(8, 'a nova senha deve ter pelo menos 8 caracteres')->max(200),
            ]), $req->corpo);
            $limites = new Limites($req->banco);
            $ate = $limites->loginBloqueadoAte($u['login'], $req->ip);
            if ($ate !== null) {
                $minutos = max(1, (int) ceil(($ate - time()) / 60));
                throw new ErroHttp(429, "Muitas tentativas de senha errada. Tente de novo em {$minutos} min.");
            }
            $l = $req->banco->uma('SELECT hash_senha FROM usuario WHERE id = ?', [$u['id']]);
            if ($l === null || !Util::conferirSenha($d['senhaAtual'], $l['hash_senha'])) {
                $limites->loginFalhou($u['login'], $req->ip);
                throw new ErroHttp(400, 'a senha atual não confere');
            }
            $limites->loginAcertou($u['login'], $req->ip);
            $tokenAtual = Util::hashToken($req->token());
            $req->banco->transacao(static function ($tx) use ($u, $d, $tokenAtual) {
                $tx->executar('UPDATE usuario SET hash_senha = ? WHERE id = ?', [Util::gerarHashSenha($d['novaSenha']), $u['id']]);
                $tx->executar('DELETE FROM sessao WHERE usuario_id = ? AND hash_token <> ?', [$u['id'], $tokenAtual]);
            });
            return ['ok' => true];
        });
    }
}
