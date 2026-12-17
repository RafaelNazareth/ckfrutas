<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Dominio\Permissoes;
use Frutas\Nucleo\App;
use Frutas\Nucleo\Banco;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\Util;
use Frutas\Nucleo\V;

/** Matriz de permissões ajustável pela ADMIN (apps/api/src/rotas/permissoes.ts; doc 32 item G; Q-020). */
final class PermissoesRotas
{
    public static function registrar(App $app): void
    {
        $app->get('/api/permissoes', static function (Req $req) {
            $req->exigir('usuario.gerenciar');
            $acoes = [];
            foreach (Permissoes::ACOES as $acao => [, , $descricao]) {
                $padrao = [];
                $efetivo = [];
                foreach (Permissoes::PERFIS as $p) {
                    $padrao[$p] = Permissoes::pode($p, $acao);
                    $efetivo[$p] = Permissoes::podeComAjustes($req->ajustes, $p, $acao);
                }
                $acoes[] = ['acao' => $acao, 'descricao' => $descricao, 'ajustavel' => Permissoes::ajustavel($acao), 'padrao' => $padrao, 'efetivo' => $efetivo];
            }
            return ['acoes' => $acoes];
        });

        $app->put('/api/permissoes', static function (Req $req) {
            $usuario = $req->exigir('usuario.gerenciar');
            $d = V::validar(V::object(['perfil' => V::string(), 'acao' => V::string(), 'permitido' => V::boolean()->nullable()]), $req->corpo);
            $acao = Permissoes::validarAjuste($d['perfil'], $d['acao']);
            $req->banco->transacao(static function (Banco $tx) use ($d, $acao, $usuario) {
                $antes = $tx->uma('SELECT permitido FROM permissao_ajuste WHERE perfil = ? AND acao = ? FOR UPDATE', [$d['perfil'], $acao]);
                if ($d['permitido'] === null) {
                    $tx->executar('DELETE FROM permissao_ajuste WHERE perfil = ? AND acao = ?', [$d['perfil'], $acao]);
                } else {
                    $tx->executar(
                        'INSERT INTO permissao_ajuste (perfil, acao, permitido, atualizado_por) VALUES (?, ?, ?, ?)
                         ON DUPLICATE KEY UPDATE permitido = VALUES(permitido), atualizado_em = NOW(3), atualizado_por = VALUES(atualizado_por)',
                        [$d['perfil'], $acao, $d['permitido'], $usuario['id']],
                    );
                }
                $tx->executar(
                    "INSERT INTO log_alteracao (id, entidade, entidade_id, campo, valor_anterior, valor_novo, usuario_id)
                     VALUES (?, 'permissao', ?, ?, ?, ?, ?)",
                    [
                        Util::uuidv7(), $usuario['id'], "{$d['perfil']}:{$acao}",
                        $antes ? ($antes['permitido'] ? 'true' : 'false') : 'padrão',
                        $d['permitido'] === null ? 'padrão' : ($d['permitido'] ? 'true' : 'false'),
                        $usuario['id'],
                    ],
                );
            });
            $ajustes = App::carregarAjustes($req->banco);
            return ['perfil' => $d['perfil'], 'acao' => $acao, 'efetivo' => Permissoes::podeComAjustes($ajustes, $d['perfil'], $acao)];
        });
    }
}
