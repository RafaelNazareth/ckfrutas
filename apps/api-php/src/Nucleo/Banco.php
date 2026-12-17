<?php
declare(strict_types=1);

namespace Frutas\Nucleo;

use PDO;
use PDOStatement;

/**
 * Acesso ao MySQL/MariaDB com SQL explícito (equivale a apps/api/src/banco.ts).
 *
 * Convenções (ver apps/api-php/LEIA-ME.md):
 * - Placeholders: `?` ou `$1, $2…` (estilo PostgreSQL, facilita portar o SQL da API em Node; `$n` repetido vale).
 * - Datas no banco: DATETIME(3) em UTC (a conexão usa time_zone '+00:00'). Ao LER, colunas DATETIME/TIMESTAMP
 *   viram ISO 8601 com "Z" ('2026-12-17T04:00:00.000Z'), igual ao JSON do Node. DATE vira 'AAAA-MM-DD'.
 * - TINYINT(1) vira bool; inteiros vêm como int; DECIMAL (ex.: SUM de bigint) vira int (ou float se tiver fração).
 *   Expressão calculada que devolve 0/1 (ex.: `x IS NOT NULL AS tem`) NÃO vira bool sozinha: converta na rota.
 * - Parâmetros: bool → 0/1; \DateTimeInterface → 'Y-m-d H:i:s.v' em UTC.
 */
final class Banco
{
    private int $profundidade = 0;

    public function __construct(public readonly PDO $pdo)
    {
    }

    /** @param array{host:string,porta?:int,banco:string,usuario:string,senha:string} $c */
    public static function conectar(array $c): self
    {
        $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', $c['host'], $c['porta'] ?? 3306, $c['banco']);
        $pdo = new PDO($dsn, $c['usuario'], $c['senha'], [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_STRINGIFY_FETCHES => false,
        ]);
        $pdo->exec("SET time_zone = '+00:00'");
        $pdo->exec("SET SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'");
        $pdo->exec('SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED');
        return new self($pdo);
    }

    /** Executa e devolve as linhas (SELECT) já convertidas; em INSERT/UPDATE/DELETE devolve []. */
    public function query(string $sql, array $params = []): array
    {
        $st = $this->preparar($sql, $params);
        if ($st->columnCount() === 0) {
            return [];
        }
        $conversores = $this->conversores($st);
        $linhas = [];
        while (($l = $st->fetch(PDO::FETCH_ASSOC)) !== false) {
            foreach ($conversores as $col => $fn) {
                if ($l[$col] !== null) {
                    $l[$col] = $fn($l[$col]);
                }
            }
            $linhas[] = $l;
        }
        return $linhas;
    }

    /** Primeira linha ou null. */
    public function uma(string $sql, array $params = []): ?array
    {
        return $this->query($sql, $params)[0] ?? null;
    }

    /** Executa um comando e devolve as linhas afetadas. */
    public function executar(string $sql, array $params = []): int
    {
        return $this->preparar($sql, $params)->rowCount();
    }

    /**
     * Transação. Aninhada = reaproveita a de fora (não há savepoint: quem está dentro não deve capturar erro de SQL
     * e seguir). Falha no COMMIT por conexão perdida vira ErroCommitIncerto (não dá para saber se gravou).
     * @template T
     * @param callable(Banco):T $fn
     * @return T
     */
    public function transacao(callable $fn): mixed
    {
        if ($this->profundidade > 0) {
            $this->profundidade++;
            try {
                return $fn($this);
            } finally {
                $this->profundidade--;
            }
        }
        $this->pdo->beginTransaction();
        $this->profundidade = 1;
        try {
            $resultado = $fn($this);
        } catch (\Throwable $e) {
            $this->profundidade = 0;
            try {
                if ($this->pdo->inTransaction()) {
                    $this->pdo->rollBack();
                }
            } catch (\Throwable) {
                // conexão em estado desconhecido: o erro original é o que importa
            }
            throw $e;
        }
        $this->profundidade = 0;
        try {
            $this->pdo->commit();
        } catch (\PDOException $e) {
            if (ErrosBanco::ehConexaoPerdida($e)) {
                throw new ErroCommitIncerto($e);
            }
            throw $e;
        }
        return $resultado;
    }

    public function emTransacao(): bool
    {
        return $this->profundidade > 0;
    }

    private function preparar(string $sql, array $params): PDOStatement
    {
        [$sql, $params] = self::traduzirPlaceholders($sql, $params);
        $st = $this->pdo->prepare($sql);
        $i = 1;
        foreach ($params as $v) {
            if ($v instanceof \DateTimeInterface) {
                $v = self::paraBanco($v);
            }
            if (is_bool($v)) {
                $st->bindValue($i, $v ? 1 : 0, PDO::PARAM_INT);
            } elseif (is_int($v)) {
                $st->bindValue($i, $v, PDO::PARAM_INT);
            } elseif ($v === null) {
                $st->bindValue($i, null, PDO::PARAM_NULL);
            } elseif (is_float($v)) {
                $st->bindValue($i, (string) $v, PDO::PARAM_STR);
            } elseif (is_array($v) || is_object($v)) {
                $st->bindValue($i, json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), PDO::PARAM_STR);
            } else {
                $st->bindValue($i, (string) $v, PDO::PARAM_STR);
            }
            $i++;
        }
        $st->execute();
        return $st;
    }

    /** `$1…$n` (estilo pg) → `?` com os parâmetros na ordem de uso. Ignora `$` dentro de aspas simples. */
    public static function traduzirPlaceholders(string $sql, array $params): array
    {
        if (!preg_match('/\$\d/', $sql)) {
            return [$sql, array_values($params)];
        }
        $saida = '';
        $novos = [];
        $n = strlen($sql);
        $emAspas = false;
        for ($i = 0; $i < $n; $i++) {
            $c = $sql[$i];
            if ($c === "'") {
                $emAspas = !$emAspas;
                $saida .= $c;
                continue;
            }
            if (!$emAspas && $c === '$' && $i + 1 < $n && ctype_digit($sql[$i + 1])) {
                $j = $i + 1;
                while ($j < $n && ctype_digit($sql[$j])) {
                    $j++;
                }
                $idx = (int) substr($sql, $i + 1, $j - $i - 1);
                if (!array_key_exists($idx - 1, $params)) {
                    throw new \LogicException("parâmetro \${$idx} não informado");
                }
                $novos[] = $params[$idx - 1];
                $saida .= '?';
                $i = $j - 1;
                continue;
            }
            $saida .= $c;
        }
        return [$saida, $novos];
    }

    /** Instante PHP → texto DATETIME(3) em UTC. */
    public static function paraBanco(\DateTimeInterface $d): string
    {
        return \DateTimeImmutable::createFromInterface($d)->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s.v');
    }

    /** Texto DATETIME do banco (UTC) → ISO 8601 com Z e milissegundos, como o toISOString() do Node. */
    public static function isoDoBanco(string $v): string
    {
        $d = \DateTimeImmutable::createFromFormat('Y-m-d H:i:s.u', strlen($v) > 19 ? $v : $v . '.000', new \DateTimeZone('UTC'));
        if ($d === false) {
            return $v;
        }
        return $d->format('Y-m-d\TH:i:s.v\Z');
    }

    /** @return array<string, callable> */
    private function conversores(PDOStatement $st): array
    {
        $conv = [];
        for ($i = 0, $n = $st->columnCount(); $i < $n; $i++) {
            $m = $st->getColumnMeta($i);
            if ($m === false) {
                continue;
            }
            $tipo = strtoupper((string) ($m['native_type'] ?? ''));
            $nome = $m['name'];
            $fn = match (true) {
                $tipo === 'TINY' && (int) ($m['len'] ?? 0) === 1 => static fn ($v) => (bool) (int) $v,
                in_array($tipo, ['TINY', 'SHORT', 'LONG', 'LONGLONG', 'INT24', 'YEAR'], true) => static fn ($v) => (int) $v,
                $tipo === 'NEWDECIMAL' || $tipo === 'DECIMAL' => static function ($v) {
                    $s = (string) $v;
                    if (preg_match('/^-?\d+(\.0+)?$/', $s)) {
                        return (int) $s;
                    }
                    return (float) $s;
                },
                $tipo === 'DOUBLE' || $tipo === 'FLOAT' => static fn ($v) => (float) $v,
                $tipo === 'DATETIME' || $tipo === 'TIMESTAMP' => static fn ($v) => self::isoDoBanco((string) $v),
                default => null,
            };
            if ($fn !== null) {
                $conv[$nome] = $fn;
            }
        }
        return $conv;
    }
}
