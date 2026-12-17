<?php
declare(strict_types=1);

namespace Frutas\Nucleo;

/**
 * Classificação de erros do MySQL/MariaDB (equivale a apps/api/src/errosBanco.ts, que usa SQLSTATE do PostgreSQL).
 * Usa o código do driver (errorInfo[1]):
 * - DUPLICADO: 1062 (chave repetida; no PG era 23505) → 409.
 * - REFERENCIA: 1452/1451/1216/1217 (FK; no PG 23503) → 400.
 * - TRANSITORIO: deadlock 1213, espera de lock 1205, conexão 2002/2006/2013, servidor ocupado 1040/1203 → 503 "reenvie".
 * - DADOS: CHECK (3819 MySQL / 4025 MariaDB), valor fora da faixa 1264, texto longo 1406, nulo 1048, data 1292, 1366.
 */
final class ErrosBanco
{
    private const TRANSITORIOS = [1213, 1205, 2002, 2003, 2006, 2013, 1040, 1203, 1053, 1927];
    private const DADOS = [3819, 4025, 1264, 1406, 1048, 1292, 1366, 1265, 1690];

    public static function codigo(\Throwable $e): ?int
    {
        if ($e instanceof \PDOException) {
            $info = $e->errorInfo;
            if (is_array($info) && isset($info[1]) && is_numeric($info[1])) {
                return (int) $info[1];
            }
            if (preg_match('/SQLSTATE\[[^\]]+\]:? [^:]*: (\d{4})/', $e->getMessage(), $m)) {
                return (int) $m[1];
            }
            if (str_contains($e->getMessage(), 'server has gone away') || str_contains($e->getMessage(), 'Lost connection')) {
                return 2006;
            }
        }
        if ($e instanceof ErroCommitIncerto) {
            return 2006;
        }
        return null;
    }

    /** 'TRANSITORIO' | 'DUPLICADO' | 'REFERENCIA' | 'DADOS' | null */
    public static function classificar(\Throwable $e): ?string
    {
        $c = self::codigo($e);
        if ($c === null) {
            return null;
        }
        if (in_array($c, self::TRANSITORIOS, true)) {
            return 'TRANSITORIO';
        }
        if ($c === 1062) {
            return 'DUPLICADO';
        }
        if (in_array($c, [1452, 1451, 1216, 1217], true)) {
            return 'REFERENCIA';
        }
        if (in_array($c, self::DADOS, true)) {
            return 'DADOS';
        }
        return null;
    }

    public static function ehConexaoPerdida(\Throwable $e): bool
    {
        $c = self::codigo($e);
        return in_array($c, [2002, 2003, 2006, 2013], true);
    }
}
