<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Dominio\DespesasDominio;
use Frutas\Dominio\RelatoriosDominio;
use Frutas\Nucleo\App;
use Frutas\Nucleo\Banco;
use Frutas\Nucleo\ErroHttp;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\Resposta;
use Frutas\Nucleo\Util;
use Frutas\Nucleo\V;

/**
 * Despesas simples da loja (apps/api/src/rotas/despesas.ts; IF-25). Lançar/estornar: `despesa.lancar` (ADMIN; PROVISÓRIO).
 * Ver: `consulta.relatorios`. Nunca apaga: o estorno é uma linha ESTORNO com o mesmo valor e a mesma data.
 */
final class Despesas
{
    private static function data(): V
    {
        return V::string()->regex('/^\d{4}-\d{2}-\d{2}$/', 'use AAAA-MM-DD');
    }

    /** @return array{de:string,ate:string,dias:int} */
    public static function lerPeriodo(mixed $query): array
    {
        $q = V::validar(V::object(['de' => self::data()->optional(), 'ate' => self::data()->optional()]), $query);
        $ate = $q['ate'] ?? Util::dataLocal(Util::agora());
        $p = ['de' => $q['de'] ?? RelatoriosDominio::periodoPadrao($ate)['de'], 'ate' => $ate];
        return $p + ['dias' => RelatoriosDominio::validarPeriodo($p)];
    }

    /**
     * Despesas vivas (sem estorno) do período, somadas por categoria; maior primeiro.
     * @return list<array{categoria:string,valorCentavos:int}>
     */
    public static function despesasPorCategoria(Banco $db, array $p): array
    {
        $linhas = $db->query(
            "SELECT d.categoria, SUM(d.valor_centavos) AS valor
               FROM despesa d
              WHERE d.tipo = 'DESPESA' AND d.data BETWEEN ? AND ?
                AND NOT EXISTS (SELECT 1 FROM despesa e WHERE e.estorna_id = d.id)
              GROUP BY d.categoria
              ORDER BY SUM(d.valor_centavos) DESC, d.categoria",
            [$p['de'], $p['ate']],
        );
        return array_map(static fn ($l) => ['categoria' => $l['categoria'], 'valorCentavos' => \Frutas\Dominio\RelatoriosDominio::limitar($l['valor'])], $linhas);
    }

    public static function registrar(App $app): void
    {
        $app->get('/api/despesas', static function (Req $req) {
            $req->exigir('consulta.relatorios');
            $periodo = self::lerPeriodo($req->query);
            $linhas = $req->banco->query(
                "SELECT d.id, DATE_FORMAT(d.data, '%Y-%m-%d') AS data, d.descricao, d.categoria, d.valor_centavos, d.forma_pagamento,
                        d.criado_em, u.nome AS usuario_nome,
                        e.id AS estorno_id, e.motivo AS motivo_estorno, e.criado_em AS estornada_em, ue.nome AS estornada_por
                   FROM despesa d
                   JOIN usuario u ON u.id = d.usuario_id
                   LEFT JOIN despesa e ON e.estorna_id = d.id
                   LEFT JOIN usuario ue ON ue.id = e.usuario_id
                  WHERE d.tipo = 'DESPESA' AND d.data BETWEEN ? AND ?
                  ORDER BY d.data DESC, d.criado_em DESC, d.id DESC",
                [$periodo['de'], $periodo['ate']],
            );
            $despesas = [];
            $total = 0;
            foreach ($linhas as $l) {
                $estornada = $l['estorno_id'] !== null;
                $valor = (int) Util::num($l['valor_centavos']);
                if (!$estornada) {
                    $total += $valor;
                }
                $despesas[] = [
                    'id' => $l['id'],
                    'data' => substr((string) $l['data'], 0, 10),
                    'descricao' => $l['descricao'],
                    'categoria' => $l['categoria'],
                    'valorCentavos' => $valor,
                    'formaPagamento' => $l['forma_pagamento'] ?? null,
                    'usuarioNome' => $l['usuario_nome'],
                    'criadoEm' => $l['criado_em'],
                    'estornada' => $estornada,
                    'motivoEstorno' => $l['motivo_estorno'] ?? null,
                    'estornadaEm' => $l['estornada_em'] ?? null,
                    'estornadaPor' => $l['estornada_por'] ?? null,
                ];
            }
            return [
                'periodo' => $periodo,
                'despesas' => $despesas,
                'totalCentavos' => $total,
                'porCategoria' => self::despesasPorCategoria($req->banco, $periodo),
            ];
        });

        $app->post('/api/despesas', static function (Req $req) {
            $usuario = $req->exigir('despesa.lancar');
            $d = V::validar(V::object([
                'data' => self::data()->optional(),
                'descricao' => V::string()->limpo()->trim()->min(1, 'informe a descrição')->max(200),
                'categoria' => V::string()->limpo()->max(200),
                'valorCentavos' => V::number()->int()->positive('informe o valor')->max(1_000_000_000),
                'formaPagamento' => V::enum(DespesasDominio::FORMAS_PAGAMENTO),
            ]), $req->corpo);
            $hoje = Util::dataLocal(Util::agora());
            $dia = $d['data'] ?? $hoje;
            DespesasDominio::validarDataDespesa($dia, $hoje);
            $categoria = DespesasDominio::normalizarCategoria($d['categoria']);
            $id = Util::uuidv7();
            $req->banco->executar(
                "INSERT INTO despesa (id, tipo, data, descricao, categoria, valor_centavos, forma_pagamento, usuario_id)
                 VALUES (?, 'DESPESA', ?, ?, ?, ?, ?, ?)",
                [$id, $dia, $d['descricao'], $categoria, $d['valorCentavos'], $d['formaPagamento'], $usuario['id']],
            );
            return Resposta::json(['id' => $id], 201);
        });

        /** Estorno do valor inteiro, na mesma data da despesa (corrige lançamento errado sem apagar). */
        $app->post('/api/despesas/:id/estornar', static function (Req $req) {
            $usuario = $req->exigir('despesa.lancar');
            $id = strtolower($req->id());
            $b = V::validar(V::object(['motivo' => V::string()->limpo()->trim()->min(3, 'diga o motivo do estorno')->max(300)]), $req->corpo);
            $motivo = $b['motivo'];
            $estornoId = Util::uuidv7();
            $req->banco->transacao(static function (Banco $tx) use ($id, $motivo, $usuario, $estornoId) {
                $original = $tx->uma(
                    "SELECT id, tipo, DATE_FORMAT(data, '%Y-%m-%d') AS data, descricao, categoria, valor_centavos, forma_pagamento
                       FROM despesa WHERE id = ? FOR UPDATE",
                    [$id],
                );
                if ($original === null) {
                    throw new ErroHttp(404, 'despesa não encontrada');
                }
                if ($original['tipo'] !== 'DESPESA') {
                    throw new ErroHttp(400, 'um estorno não pode ser estornado');
                }
                if ($tx->uma('SELECT 1 AS um FROM despesa WHERE estorna_id = ?', [$id]) !== null) {
                    throw new ErroHttp(400, 'esta despesa já foi estornada');
                }
                $tx->executar(
                    "INSERT INTO despesa (id, tipo, data, descricao, categoria, valor_centavos, forma_pagamento, estorna_id, motivo, usuario_id)
                     VALUES (?, 'ESTORNO', ?, ?, ?, ?, ?, ?, ?, ?)",
                    [
                        $estornoId,
                        substr((string) $original['data'], 0, 10),
                        $original['descricao'],
                        $original['categoria'],
                        (int) Util::num($original['valor_centavos']),
                        $original['forma_pagamento'],
                        $original['id'],
                        $motivo,
                        $usuario['id'],
                    ],
                );
            });
            return Resposta::json(['id' => $estornoId], 201);
        });
    }
}
