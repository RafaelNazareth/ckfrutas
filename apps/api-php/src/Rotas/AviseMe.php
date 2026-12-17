<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Dominio\AviseMe as Regras;
use Frutas\Nucleo\App;
use Frutas\Nucleo\ErroHttp;
use Frutas\Nucleo\ErroValorInvalido;
use Frutas\Nucleo\ErrosBanco;
use Frutas\Nucleo\Limites;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\Resposta;
use Frutas\Nucleo\Util;
use Frutas\Servicos\Fotos;

/**
 * "Avise-me quando chegar" (apps/api/src/rotas/aviseMe.ts; IF-02, Fase 3; tabela na migração 013).
 *
 * PÚBLICA (sem login): POST /api/loja/avise-me { produtoId, nome, whatsapp, aceite }. Corpo até 2 KB; telefone BR
 * validado; um pedido EM ABERTO por produto + telefone; até 10 pedidos por IP por hora (no banco, via Limites) e até
 * 20 avisos em aberto por telefone; só produto do site ESGOTADO. A resposta é a mesma para "novo" e "já estava".
 *
 * RETAGUARDA (pedido.gerenciar): lista por produto (os que voltaram primeiro); marcar avisado / descartar.
 */
final class AviseMe
{
    private const ROTA_PUBLICA = '/api/loja/avise-me';
    private const LIMITE_CORPO = 2048;
    private const MAXIMO_POR_IP_HORA = 10;
    private const MAXIMO_ABERTOS_POR_TELEFONE = 20;
    private const UUID = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    private const SQL_PRODUTO = 'SELECT p.id, p.ativo, p.vendido_online, p.esgotado_manual, p.margem_seguranca_milesimos,
            COALESCE(s.quantidade_milesimos, 0) AS saldo, COALESCE(s.reservado_milesimos, 0) AS reservado
       FROM produto p LEFT JOIN saldo_estoque s ON s.produto_id = p.id';

    private static function rotulo(array $l): string
    {
        return Regras::rotuloNoSite(
            (int) $l['saldo'],
            (int) $l['reservado'],
            (int) $l['margem_seguranca_milesimos'],
            (bool) $l['esgotado_manual'],
            (bool) $l['ativo'] && (bool) $l['vendido_online'],
        );
    }

    private static function comparaNome(string $a, string $b): int
    {
        static $col = null;
        if ($col === null) {
            $col = class_exists(\Collator::class) ? new \Collator('pt_BR') : false;
        }
        return $col ? (int) $col->compare($a, $b) : strcasecmp($a, $b);
    }

    public static function registrar(App $app): void
    {
        $cors = ['cors' => 'POST, OPTIONS'];

        $app->options(self::ROTA_PUBLICA, static fn () => Resposta::vazia(204), $cors);

        // Pública de propósito: não chama exigir().
        $app->post(self::ROTA_PUBLICA, static function (Req $req) {
            $semCache = ['cache-control' => 'no-store'];
            try {
                $freio = (new Limites($req->banco))->registrar('avise-me-ip', Util::chaveIp($req->ip), self::MAXIMO_POR_IP_HORA, 60 * 60);
                if (!$freio['permitido']) {
                    throw new ErroHttp(429, 'Muitos pedidos de aviso deste aparelho. Tente de novo mais tarde.', null,
                        ['retry-after' => (string) $freio['esperarSegundos']]);
                }
                $d = Regras::validarPedido($req->corpo);
                if (!preg_match(self::UUID, $d['produtoId'])) {
                    throw new ErroHttp(404, 'produto não encontrado');
                }
                $produtoId = strtolower($d['produtoId']);
                $p = $req->banco->uma(self::SQL_PRODUTO . ' WHERE p.id = ?', [$produtoId]);
                if ($p === null || !$p['ativo'] || !$p['vendido_online']) {
                    throw new ErroHttp(404, 'produto não encontrado');
                }
                if (self::rotulo($p) === 'DISPONIVEL') {
                    throw new ErroHttp(409, 'este produto está disponível agora: pode comprar');
                }
                $abertos = $req->banco->uma(
                    'SELECT COUNT(*) AS n FROM aviso_chegada WHERE whatsapp = ? AND avisado_em IS NULL AND descartado_em IS NULL',
                    [$d['whatsapp']],
                );
                if ((int) ($abertos['n'] ?? 0) >= self::MAXIMO_ABERTOS_POR_TELEFONE) {
                    throw new ErroHttp(429, 'Este WhatsApp já tem muitos avisos pendentes.');
                }
                // ON CONFLICT ... DO NOTHING do PG: aqui captura a chave repetida (1062) do índice aviso_chegada_aberto.
                try {
                    $req->banco->executar(
                        'INSERT INTO aviso_chegada (id, produto_id, nome, whatsapp, aceite_em) VALUES (?, ?, ?, ?, NOW(3))',
                        [Util::uuidv7(), $produtoId, $d['nome'], $d['whatsapp']],
                    );
                } catch (\Throwable $e) {
                    if (ErrosBanco::codigo($e) !== 1062) {
                        throw $e;
                    }
                }
                // Mesmo status para novo e já existente: o código HTTP não revela se o telefone já pediu aviso (loja-03).
                return Resposta::json(['registrado' => true], 201, $semCache);
            } catch (ErroHttp $e) {
                throw new ErroHttp($e->status, $e->getMessage(), $e->detalhes, $e->cabecalhos + $semCache);
            } catch (ErroValorInvalido $e) {
                throw new ErroHttp(400, $e->getMessage(), null, $semCache);
            }
        }, $cors + ['limiteCorpo' => self::LIMITE_CORPO]);

        /** Interessados em aberto, agrupados por produto: os que voltaram primeiro, depois os mais pedidos. */
        $app->get('/api/avise-me', static function (Req $req) {
            $req->exigir('pedido.gerenciar');
            $linhas = $req->banco->query(
                'SELECT a.id, a.produto_id, a.nome, a.whatsapp, a.criado_em, p.nome AS produto_nome, ' . Fotos::sql('p') . ' AS foto_url,
                        p.ativo, p.vendido_online, p.esgotado_manual, p.margem_seguranca_milesimos,
                        COALESCE(s.quantidade_milesimos, 0) AS saldo, COALESCE(s.reservado_milesimos, 0) AS reservado
                   FROM aviso_chegada a
                   JOIN produto p ON p.id = a.produto_id
                   LEFT JOIN saldo_estoque s ON s.produto_id = p.id
                  WHERE a.avisado_em IS NULL AND a.descartado_em IS NULL
                  ORDER BY a.criado_em, a.id
                  LIMIT 2000',
            );
            $porProduto = [];
            foreach ($linhas as $l) {
                $pid = $l['produto_id'];
                if (!isset($porProduto[$pid])) {
                    $porProduto[$pid] = [
                        'produtoId' => $pid,
                        'nome' => $l['produto_nome'],
                        'fotoUrl' => Fotos::urlDaLinha($l['foto_url']),
                        'voltou' => self::rotulo($l) === 'DISPONIVEL',
                        'interessados' => [],
                    ];
                }
                $porProduto[$pid]['interessados'][] = [
                    'id' => $l['id'],
                    'nome' => $l['nome'],
                    'whatsapp' => $l['whatsapp'],
                    'criadoEm' => $l['criado_em'],
                ];
            }
            $produtos = array_values($porProduto);
            usort($produtos, static fn ($a, $b) => ((int) $b['voltou'] - (int) $a['voltou'])
                ?: (count($b['interessados']) - count($a['interessados']))
                ?: self::comparaNome($a['nome'], $b['nome']));
            return [
                'produtos' => $produtos,
                'voltaram' => count(array_filter($produtos, static fn ($p) => $p['voltou'])),
            ];
        });

        /** A pessoa da loja mandou a mensagem: marca como avisado (repetir devolve o mesmo horário). */
        $app->post('/api/avise-me/:id/avisado', static function (Req $req) {
            $usuario = $req->exigir('pedido.gerenciar');
            $id = strtolower($req->id());
            $req->banco->executar(
                'UPDATE aviso_chegada SET avisado_em = COALESCE(avisado_em, NOW(3)), avisado_por = COALESCE(avisado_por, ?)
                  WHERE id = ? AND descartado_em IS NULL',
                [$usuario['id'], $id],
            );
            $l = $req->banco->uma('SELECT avisado_em, descartado_em FROM aviso_chegada WHERE id = ?', [$id]);
            if ($l === null) {
                throw new ErroHttp(404, 'pedido de aviso não encontrado');
            }
            if ($l['descartado_em'] !== null || $l['avisado_em'] === null) {
                throw new ErroHttp(409, 'este pedido de aviso foi descartado');
            }
            return ['id' => $id, 'avisadoEm' => $l['avisado_em']];
        });

        /** Pedido falso, repetido ou que a loja não vai atender: sai da lista (o registro fica). */
        $app->post('/api/avise-me/:id/descartar', static function (Req $req) {
            $usuario = $req->exigir('pedido.gerenciar');
            $id = strtolower($req->id());
            $req->banco->executar(
                'UPDATE aviso_chegada SET descartado_em = COALESCE(descartado_em, NOW(3)), descartado_por = COALESCE(descartado_por, ?)
                  WHERE id = ? AND avisado_em IS NULL',
                [$usuario['id'], $id],
            );
            $l = $req->banco->uma('SELECT avisado_em, descartado_em FROM aviso_chegada WHERE id = ?', [$id]);
            if ($l === null) {
                throw new ErroHttp(404, 'pedido de aviso não encontrado');
            }
            if ($l['avisado_em'] !== null || $l['descartado_em'] === null) {
                throw new ErroHttp(409, 'este cliente já foi avisado');
            }
            return ['id' => $id, 'descartadoEm' => $l['descartado_em']];
        });
    }
}
