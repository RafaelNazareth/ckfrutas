<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Dominio\Permissoes;
use Frutas\Nucleo\App;
use Frutas\Nucleo\Banco;
use Frutas\Nucleo\ErroHttp;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\Resposta;
use Frutas\Nucleo\Util;
use Frutas\Nucleo\V;

/** Usuários (apps/api/src/rotas/usuarios.ts). */
final class Usuarios
{
    private static function login(): V
    {
        return V::string()->trim()->toLowerCase()->regex('/^[a-z0-9._-]{3,40}$/', 'login: 3 a 40 caracteres (letras, números, ponto, hífen)');
    }

    private static function senha(): V
    {
        return V::string()->min(8, 'a senha deve ter pelo menos 8 caracteres')->max(200);
    }

    /** @param array{nome:string,login:string,senha:string,perfil:string} $d */
    public static function criarUsuario(Banco $banco, array $d): string
    {
        $id = Util::uuidv7();
        $banco->executar(
            'INSERT INTO usuario (id, nome, login, hash_senha, perfil) VALUES (?, ?, ?, ?, ?)',
            [$id, $d['nome'], mb_strtolower($d['login'], 'UTF-8'), Util::gerarHashSenha($d['senha']), $d['perfil']],
        );
        return $id;
    }

    public static function registrar(App $app): void
    {
        $app->get('/api/usuarios', static function (Req $req) {
            $req->exigir('usuario.gerenciar');
            return $req->banco->query('SELECT id, nome, login, perfil, ativo, criado_em AS criadoEm FROM usuario ORDER BY nome');
        });

        $app->post('/api/usuarios', static function (Req $req) {
            $req->exigir('usuario.gerenciar');
            $d = V::validar(V::object([
                'nome' => V::string()->limpo()->trim()->min(1)->max(100)->regex('/[\p{L}\p{N}]/u', 'o nome precisa ter letras ou números'),
                'login' => self::login(),
                'senha' => self::senha(),
                'perfil' => V::enum(Permissoes::PERFIS),
            ]), $req->corpo);
            return Resposta::json(['id' => self::criarUsuario($req->banco, $d)], 201);
        });

        $app->patch('/api/usuarios/:id', static function (Req $req) {
            $eu = $req->exigir('usuario.gerenciar');
            $id = $req->id();
            $d = V::validar(V::object([
                'nome' => V::string()->limpo()->trim()->min(1)->max(100)->regex('/[\p{L}\p{N}]/u', 'o nome precisa ter letras ou números')->optional(),
                'perfil' => V::enum(Permissoes::PERFIS)->optional(),
                'ativo' => V::boolean()->optional(),
                'senha' => self::senha()->optional(),
            ]), $req->corpo);
            return $req->banco->transacao(static function (Banco $tx) use ($id, $d, $eu) {
                $atual = $tx->uma('SELECT perfil, ativo FROM usuario WHERE id = ? FOR UPDATE', [$id]);
                if ($atual === null) {
                    throw new ErroHttp(404, 'usuário não encontrado');
                }
                $perdeAdmin = $atual['perfil'] === 'ADMIN' && $atual['ativo']
                    && ((array_key_exists('ativo', $d) && $d['ativo'] === false) || (isset($d['perfil']) && $d['perfil'] !== 'ADMIN'));
                if ($perdeAdmin) {
                    if ($id === $eu['id']) {
                        throw new ErroHttp(400, 'você não pode remover o seu próprio acesso de administrador');
                    }
                    $t = $tx->uma("SELECT COUNT(*) AS total FROM usuario WHERE perfil = 'ADMIN' AND ativo = 1");
                    if ((int) $t['total'] <= 1) {
                        throw new ErroHttp(400, 'precisa existir pelo menos um administrador ativo');
                    }
                }
                $tx->executar(
                    'UPDATE usuario SET nome = COALESCE(?, nome), perfil = COALESCE(?, perfil), ativo = COALESCE(?, ativo),
                            hash_senha = COALESCE(?, hash_senha) WHERE id = ?',
                    [$d['nome'] ?? null, $d['perfil'] ?? null, $d['ativo'] ?? null, isset($d['senha']) ? Util::gerarHashSenha($d['senha']) : null, $id],
                );
                if ((array_key_exists('ativo', $d) && $d['ativo'] === false) || isset($d['senha'])) {
                    $tx->executar('DELETE FROM sessao WHERE usuario_id = ?', [$id]);
                }
                return ['ok' => true];
            });
        });
    }
}
