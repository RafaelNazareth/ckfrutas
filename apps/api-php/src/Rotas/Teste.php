<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Nucleo\App;
use Frutas\Nucleo\Banco;
use Frutas\Nucleo\ErroHttp;
use Frutas\Nucleo\Migrador;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\V;

/**
 * SÓ EM MODO DE TESTE (config 'teste' => true; NUNCA em produção): rotas que os testes da API em Node usam para rodar
 * contra o PHP (apps/api/test/ajuda.ts com TESTE_API_PHP). Cada contexto de teste ganha um banco descartável.
 */
final class Teste
{
    public static function registrar(App $app): void
    {
        $app->post('/api/_teste/banco', static function (Req $req) use ($app) {
            $nome = 'teste_' . bin2hex(random_bytes(6));
            $req->banco->executar("CREATE DATABASE `{$nome}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
            $c = $app->config['banco'];
            $c['banco'] = $nome;
            $b = Banco::conectar($c);
            Migrador::migrar($b);
            $senha = 'senha-de-teste-123';
            Usuarios::criarUsuario($b, ['nome' => 'Ketlyn', 'login' => 'ketlyn', 'senha' => $senha, 'perfil' => 'ADMIN']);
            Usuarios::criarUsuario($b, ['nome' => 'Funcionário', 'login' => 'caixa1', 'senha' => $senha, 'perfil' => 'OPERADOR']);
            Usuarios::criarUsuario($b, ['nome' => 'Jurídico', 'login' => 'juridico', 'senha' => $senha, 'perfil' => 'CONSULTA']);
            return ['banco' => $nome];
        });

        $app->delete('/api/_teste/banco', static function (Req $req) {
            $nome = (string) ($req->cabecalho('x-teste-banco') ?? '');
            if (!preg_match('/^teste_[a-z0-9_]{1,50}$/', $nome)) {
                throw new ErroHttp(400, 'banco de teste inválido');
            }
            $req->banco->executar("DROP DATABASE IF EXISTS `{$nome}`");
            return ['ok' => true];
        });

        /** Executa SQL escrito para PostgreSQL nos testes, com tradução mínima para MySQL. */
        $app->post('/api/_teste/sql', static function (Req $req) {
            $d = V::validar(V::object(['sql' => V::string(), 'params' => V::array(V::unknown()->nullable())->default([])]), $req->corpo);
            $sql = self::traduzir($d['sql']);
            // Datas ISO 8601 (com fuso) viram instante UTC, como o PostgreSQL aceitava direto.
            $params = array_map(static function ($p) {
                if (is_string($p) && preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/', $p)) {
                    return \Frutas\Nucleo\Util::instante($p) ?? $p;
                }
                return $p;
            }, $d['params']);
            $linhas = $req->banco->query($sql, $params);
            // jsonb virou LONGTEXT: devolve objeto/lista como o PostgreSQL devolvia.
            foreach ($linhas as &$l) {
                foreach ($l as $k => $v) {
                    if (is_string($v) && $v !== '' && ($v[0] === '{' || $v[0] === '[')) {
                        $j = json_decode($v, true);
                        if (json_last_error() === JSON_ERROR_NONE) {
                            $l[$k] = $j;
                        }
                    }
                }
            }
            unset($l);
            return ['linhas' => $linhas, 'sql' => $sql];
        });
    }

    /** Tradução grosseira de SQL de teste PostgreSQL → MySQL (só o que os testes usam). */
    public static function traduzir(string $sql): string
    {
        $sql = (string) preg_replace("/([a-z_]+(?:\\.[a-z_]+)?)\\s*->>\\s*'([a-zA-Z0-9_]+)'/", "JSON_UNQUOTE(JSON_EXTRACT($1, '\$.$2'))", $sql);
        $sql = (string) preg_replace("/([a-z_]+(?:\\.[a-z_]+)?)\\s*->\\s*'([a-zA-Z0-9_]+)'/", "JSON_EXTRACT($1, '\$.$2')", $sql);
        $s = preg_replace('/::(int|integer|bigint|text|uuid|date|timestamptz|timestamp|jsonb|json|numeric)\b(\[\])?/i', '', $sql);
        $s = preg_replace("/now\(\)\s*([-+])\s*interval\s*'(\d+)\s*(minute|minutes|hour|hours|day|days|second|seconds)'/i", 'NOW(3) $1 INTERVAL $2 $3', $s);
        $s = preg_replace('/INTERVAL (\d+) (MINUTE|HOUR|DAY|SECOND)S\b/i', 'INTERVAL $1 $2', $s);
        $s = preg_replace('/\bnow\(\)/i', 'NOW(3)', $s);
        $s = preg_replace('/\bcount\(\*\)/i', 'COUNT(*)', $s);
        return (string) $s;
    }
}
