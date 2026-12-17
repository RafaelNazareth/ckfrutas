<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Dominio\Cupom;
use Frutas\Nucleo\App;
use Frutas\Nucleo\ErroHttp;
use Frutas\Nucleo\ErrosBanco;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\Resposta;
use Frutas\Nucleo\Util;
use Frutas\Nucleo\V;

/**
 * Cupons de desconto do site (apps/api/src/rotas/cupons.ts; doc 32 item K; migração 015).
 * Só `cupom.gerenciar` (ADMIN, provisório). Nada é apagado: desativar.
 * Uso = pedidos com o cupom que não expiraram nem foram cancelados.
 */
final class Cupons
{
    public static function registrar(App $app): void
    {
        $app->get('/api/cupons', static function (Req $req) {
            $req->exigir('cupom.gerenciar');
            $linhas = $req->banco->query(
                "SELECT c.id, c.codigo, c.descricao, c.tipo, c.valor, c.pedido_minimo_centavos,
                        DATE_FORMAT(c.valido_de, '%Y-%m-%d') AS valido_de, DATE_FORMAT(c.valido_ate, '%Y-%m-%d') AS valido_ate,
                        c.limite_usos, c.ativo, c.criado_em,
                        (SELECT COUNT(*) FROM pedido_online p WHERE p.cupom_id = c.id AND p.status NOT IN ('EXPIRADO','CANCELADO')) AS usos,
                        (SELECT COALESCE(SUM(p.desconto_centavos), 0) FROM pedido_online p
                          WHERE p.cupom_id = c.id AND p.pago_em IS NOT NULL AND p.status <> 'CANCELADO') AS desconto_dado
                   FROM cupom c ORDER BY c.ativo DESC, c.criado_em DESC",
            );
            return [
                'cupons' => array_map(static fn (array $l) => [
                    'id' => $l['id'],
                    'codigo' => $l['codigo'],
                    'descricao' => $l['descricao'],
                    'tipo' => $l['tipo'],
                    'valor' => (int) $l['valor'],
                    'pedidoMinimoCentavos' => (int) $l['pedido_minimo_centavos'],
                    'validoDe' => $l['valido_de'],
                    'validoAte' => $l['valido_ate'],
                    'limiteUsos' => $l['limite_usos'] === null ? null : (int) $l['limite_usos'],
                    'ativo' => (bool) $l['ativo'],
                    'usos' => (int) $l['usos'],
                    'descontoDadoCentavos' => (int) $l['desconto_dado'],
                ], $linhas),
            ];
        });

        $app->post('/api/cupons', static function (Req $req) {
            $u = $req->exigir('cupom.gerenciar');
            $data = V::string()->date()->nullable();
            $d = V::validar(V::object([
                'codigo' => V::string()->max(40),
                'descricao' => V::string()->limpo()->trim()->max(200)->nullable()->optional(),
                'tipo' => V::enum(['PERCENTUAL', 'VALOR']),
                'valor' => V::number()->int()->max(\Frutas\Dominio\Tetos::MAX_CENTAVOS),
                'pedidoMinimoCentavos' => V::number()->int()->max(\Frutas\Dominio\Tetos::MAX_CENTAVOS)->default(0),
                'validoDe' => $data->default(null),
                'validoAte' => $data->default(null),
                'limiteUsos' => V::number()->int()->max(\Frutas\Dominio\Tetos::MAX_USOS)->nullable()->default(null),
            ]), $req->corpo);
            $c = Cupom::validarNovo($d + ['ativo' => true]);
            $id = Util::uuidv7();
            $descricao = isset($d['descricao']) && trim($d['descricao']) !== '' ? trim($d['descricao']) : null;
            try {
                $req->banco->executar(
                    'INSERT INTO cupom (id, codigo, descricao, tipo, valor, pedido_minimo_centavos, valido_de, valido_ate, limite_usos, criado_por)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    [$id, $c['codigo'], $descricao, $c['tipo'], $c['valor'], $c['pedidoMinimoCentavos'], $c['validoDe'], $c['validoAte'], $c['limiteUsos'], $u['id']],
                );
            } catch (\Throwable $e) {
                if (ErrosBanco::codigo($e) === 1062) {
                    throw new ErroHttp(409, "já existe um cupom {$c['codigo']}");
                }
                throw $e;
            }
            return Resposta::json(['id' => $id, 'codigo' => $c['codigo']], 201);
        });

        $app->post('/api/cupons/:id/ativo', static function (Req $req) {
            $req->exigir('cupom.gerenciar');
            $id = strtolower($req->id());
            $d = V::validar(V::object(['ativo' => V::boolean()]), $req->corpo);
            if ($req->banco->uma('SELECT id FROM cupom WHERE id = ?', [$id]) === null) {
                throw new ErroHttp(404, 'cupom não encontrado');
            }
            $req->banco->executar('UPDATE cupom SET ativo = ? WHERE id = ?', [$d['ativo'], $id]);
            return ['ok' => true];
        });
    }
}
