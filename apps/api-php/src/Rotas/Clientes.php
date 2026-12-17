<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Nucleo\App;
use Frutas\Nucleo\ErroHttp;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\Resposta;
use Frutas\Nucleo\Util;
use Frutas\Nucleo\V;

/** Clientes (apps/api/src/rotas/clientes.ts). */
final class Clientes
{
    private const SQL_SALDO = "SUM(CASE WHEN tipo IN ('PAGAMENTO','ESTORNO_DEBITO') THEN -valor_centavos ELSE valor_centavos END)";

    private static function opcional(int $max, bool $multilinha = false): V
    {
        return V::string()->limpo($multilinha)->trim()->max($max)->nullable()->optional();
    }

    private static function schema(bool $parcial): V
    {
        $op = static fn (V $v) => $parcial ? $v->optional() : $v;
        $forma = [
            'nome' => $op(V::string()->limpo()->trim()->min(1)->max(120)->regex('/[\p{L}\p{N}]/u', 'o nome precisa ter letras ou números')),
            'tipo' => $op(V::enum(['VAREJO', 'ATACADO'])),
            'responsavel' => self::opcional(120),
            'telefone' => self::opcional(30),
            'documento' => self::opcional(20),
            'endereco' => self::opcional(300),
            'observacao' => self::opcional(1000, true),
            'cicloCobranca' => V::enum(['SEMANAL', 'A_VISTA'])->optional(),
        ];
        if ($parcial) {
            $forma['ativo'] = V::boolean()->optional();
        }
        return V::object($forma);
    }

    private static function paraJson(array $l): array
    {
        return [
            'id' => $l['id'],
            'nome' => $l['nome'],
            'tipo' => $l['tipo'],
            'responsavel' => $l['responsavel'],
            'telefone' => $l['telefone'],
            'documento' => $l['documento'],
            'endereco' => $l['endereco'],
            'observacao' => $l['observacao'],
            'cicloCobranca' => $l['ciclo_cobranca'],
            'ativo' => (bool) $l['ativo'],
            'criadoEm' => $l['criado_em'],
            /** Saldo devedor atual no fiado (positivo = deve). */
            'saldoCentavos' => (int) Util::num($l['saldo'] ?? null),
        ];
    }

    /** Termo de LIKE com os curingas (%, _) tratados como texto (ESCAPE '!'). */
    private static function semCuringas(string $s): string
    {
        return Util::semCuringas($s);
    }

    /** Telefone só com dígitos, sem REGEXP_REPLACE (não existe no MySQL 5.7). */
    private static function sqlSoDigitos(string $coluna): string
    {
        $expr = "COALESCE({$coluna}, '')";
        foreach ([' ', '(', ')', '-', '.', '+', '/'] as $c) {
            $expr = "REPLACE({$expr}, '{$c}', '')";
        }
        return $expr;
    }

    public static function registrar(App $app): void
    {
        /**
         * Lista/busca clientes. `busca` sem acento e sem caixa (o collation utf8mb4_unicode_ci já ignora os dois)
         * no nome, responsável ou telefone (telefone também só pelos dígitos).
         * Ordem: nome começando pelo termo → nome contendo → só responsável/telefone; depois por nome.
         */
        $app->get('/api/clientes', static function (Req $req) {
            $req->exigir('consulta.fiado');
            $q = V::validar(V::object([
                'busca' => V::string()->trim()->max(60)->optional(),
                'tipo' => V::enum(['VAREJO', 'ATACADO'])->optional(),
                'incluirInativos' => V::enum(['true', 'false'])->optional(),
                'comDivida' => V::enum(['true', 'false'])->optional(),
            ]), $req->query);
            $filtros = [];
            $params = [];
            if (($q['incluirInativos'] ?? null) !== 'true') {
                $filtros[] = ($q['comDivida'] ?? null) === 'true' ? '(c.ativo = 1 OR COALESCE(s.saldo, 0) > 0)' : 'c.ativo = 1';
            }
            if (isset($q['tipo'])) {
                $filtros[] = 'c.tipo = ?';
                $params[] = $q['tipo'];
            }
            $ordem = 'c.nome, c.id';
            $ordemParams = [];
            $termo = $q['busca'] ?? '';
            if ($termo !== '') {
                $contem = '%' . self::semCuringas($termo) . '%';
                $casos = ["c.nome LIKE ? ESCAPE '!'", "COALESCE(c.responsavel, '') LIKE ? ESCAPE '!'", "COALESCE(c.telefone, '') LIKE ? ESCAPE '!'"];
                array_push($params, $contem, $contem, $contem);
                $digitos = preg_replace('/\D/', '', $termo);
                if (strlen($digitos) >= 3) {
                    $casos[] = self::sqlSoDigitos('c.telefone') . ' LIKE ?';
                    $params[] = '%' . $digitos . '%';
                }
                $filtros[] = '(' . implode(' OR ', $casos) . ')';
                $ordem = "CASE WHEN c.nome LIKE ? ESCAPE '!' THEN 0 WHEN c.nome LIKE ? ESCAPE '!' THEN 1 ELSE 2 END, {$ordem}";
                $ordemParams = [self::semCuringas($termo) . '%', $contem];
            }
            $where = $filtros ? 'WHERE ' . implode(' AND ', $filtros) : '';
            $linhas = $req->banco->query(
                'SELECT c.*, COALESCE(s.saldo, 0) AS saldo
                   FROM cliente c
                   LEFT JOIN (SELECT cliente_id, ' . self::SQL_SALDO . ' AS saldo FROM lancamento_fiado GROUP BY cliente_id) s
                     ON s.cliente_id = c.id
                  ' . $where . '
                  ORDER BY ' . $ordem,
                array_merge($params, $ordemParams),
            );
            return array_map([self::class, 'paraJson'], $linhas);
        });

        $app->get('/api/clientes/:id', static function (Req $req) {
            $req->exigir('consulta.fiado');
            $id = strtolower($req->id());
            $l = $req->banco->uma(
                'SELECT c.*, (SELECT ' . self::SQL_SALDO . ' FROM lancamento_fiado WHERE cliente_id = c.id) AS saldo
                   FROM cliente c WHERE c.id = ?',
                [$id],
            );
            if ($l === null) {
                throw new ErroHttp(404, 'cliente não encontrado');
            }
            return self::paraJson($l);
        });

        $app->post('/api/clientes', static function (Req $req) {
            $req->exigir('cliente.editar');
            $d = V::validar(self::schema(false), $req->corpo);
            $id = Util::uuidv7();
            $req->banco->executar(
                'INSERT INTO cliente (id, nome, tipo, responsavel, telefone, documento, endereco, observacao, ciclo_cobranca)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [
                    $id, $d['nome'], $d['tipo'], $d['responsavel'] ?? null, $d['telefone'] ?? null, $d['documento'] ?? null,
                    $d['endereco'] ?? null, $d['observacao'] ?? null,
                    $d['cicloCobranca'] ?? ($d['tipo'] === 'ATACADO' ? 'SEMANAL' : 'A_VISTA'),
                ],
            );
            return Resposta::json(['id' => $id], 201);
        });

        $app->patch('/api/clientes/:id', static function (Req $req) {
            $req->exigir('cliente.editar');
            $id = strtolower($req->id());
            $d = V::validar(self::schema(true), $req->corpo);
            // Lista fixa (whitelist) campo → coluna: só estes nomes entram no SQL.
            $mapa = [
                'nome' => 'nome',
                'tipo' => 'tipo',
                'responsavel' => 'responsavel',
                'telefone' => 'telefone',
                'documento' => 'documento',
                'endereco' => 'endereco',
                'observacao' => 'observacao',
                'cicloCobranca' => 'ciclo_cobranca',
                'ativo' => 'ativo',
            ];
            $sets = [];
            $params = [];
            foreach ($mapa as $campo => $coluna) {
                if (!array_key_exists($campo, $d)) {
                    continue;
                }
                $params[] = $d[$campo];
                $sets[] = "{$coluna} = ?";
            }
            if ($sets) {
                // Sem RETURNING: confere a existência antes (rowCount do MySQL conta só linhas MUDADAS).
                if ($req->banco->uma('SELECT id FROM cliente WHERE id = ?', [$id]) === null) {
                    throw new ErroHttp(404, 'cliente não encontrado');
                }
                $params[] = $id;
                $req->banco->executar('UPDATE cliente SET ' . implode(', ', $sets) . ' WHERE id = ?', $params);
            }
            return ['ok' => true];
        });
    }
}
