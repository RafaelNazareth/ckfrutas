<?php
declare(strict_types=1);

namespace Frutas\Nucleo;

/**
 * Validação no estilo do zod (a API em Node usa zod). Só o que a API usa:
 *
 *   $d = V::validar(V::object([
 *       'nome' => V::string()->trim()->min(1)->max(100),
 *       'perfil' => V::enum(['ADMIN', 'OPERADOR']),
 *       'ativo' => V::boolean()->optional(),
 *   ]), $req->corpo);
 *
 * Erro → ErroHttp 400 'dados inválidos' com detalhes [{campo, mensagem}] (o mesmo formato da API em Node).
 * object() descarta chaves desconhecidas (como o zod). Chave opcional ausente NÃO aparece no resultado
 * (use `$d['x'] ?? null` / array_key_exists). Diferença de null: `->nullable()` aceita null explícito.
 */
final class V
{
    /** @var list<callable> */
    private array $passos = [];
    private bool $opcional = false;
    private bool $anulavel = false;
    private bool $temPadrao = false;
    private mixed $padrao = null;
    private bool $temCatch = false;
    private mixed $valorCatch = null;

    private function __construct(private readonly string $tipo, private readonly mixed $extra = null)
    {
    }

    // ------------------------------------------------------------------ construtores

    public static function string(?string $msg = null): self
    {
        return (new self('string'))->passo(static fn ($v) => is_string($v) ? $v : throw new FalhaV($msg ?? 'esperado texto'));
    }

    public static function number(?string $msg = null): self
    {
        return (new self('number'))->passo(static function ($v) use ($msg) {
            if (is_int($v) || (is_float($v) && is_finite($v))) {
                return $v;
            }
            throw new FalhaV($msg ?? 'esperado número');
        });
    }

    public static function boolean(?string $msg = null): self
    {
        return (new self('boolean'))->passo(static fn ($v) => is_bool($v) ? $v : throw new FalhaV($msg ?? 'esperado verdadeiro ou falso'));
    }

    /** @param list<string|int> $valores */
    public static function enum(array $valores, ?string $msg = null): self
    {
        return (new self('enum'))->passo(static function ($v) use ($valores, $msg) {
            if ((is_string($v) || is_int($v)) && in_array($v, $valores, true)) {
                return $v;
            }
            throw new FalhaV($msg ?? ('valor inválido; esperado um de: ' . implode(', ', $valores)));
        });
    }

    public static function literal(mixed $valor, ?string $msg = null): self
    {
        return (new self('literal'))->passo(static fn ($v) => $v === $valor ? $v : throw new FalhaV($msg ?? 'valor inválido'));
    }

    public static function unknown(): self
    {
        return new self('unknown');
    }

    /** @param array<string, V> $forma */
    public static function object(array $forma, ?string $msg = null): self
    {
        return new self('object', ['forma' => $forma, 'msg' => $msg, 'passthrough' => false]);
    }

    public static function array(self $item, ?string $msg = null): self
    {
        return new self('array', ['item' => $item, 'msg' => $msg]);
    }

    /** @param list<V> $opcoes */
    public static function union(array $opcoes, ?string $msg = null): self
    {
        return new self('union', ['opcoes' => $opcoes, 'msg' => $msg]);
    }

    /** Objeto com chaves livres e valores do mesmo tipo (z.record). */
    public static function record(self $valor): self
    {
        return new self('record', ['valor' => $valor]);
    }

    // ------------------------------------------------------------------ modificadores

    public function optional(): self
    {
        $c = clone $this;
        $c->opcional = true;
        return $c;
    }

    public function nullable(): self
    {
        $c = clone $this;
        $c->anulavel = true;
        return $c;
    }

    /** Valor quando ausente (undefined). Também torna o campo opcional. */
    public function default(mixed $valor): self
    {
        $c = clone $this;
        $c->temPadrao = true;
        $c->padrao = $valor;
        return $c;
    }

    /** Se a validação falhar (ou faltar), usa este valor em vez de dar erro (z.catch). */
    public function catch(mixed $valor): self
    {
        $c = clone $this;
        $c->temCatch = true;
        $c->valorCatch = $valor;
        return $c;
    }

    public function passthrough(): self
    {
        $extra = $this->extra;
        $extra['passthrough'] = true;
        return $this->comExtra($extra);
    }

    public function trim(): self
    {
        return $this->passo(static fn ($v) => self::aparar($v));
    }

    /** Tira controles e marcas de direção (Texto::limpar). Use ANTES de trim()/min()/max(). */
    public function limpo(bool $multilinha = false): self
    {
        return $this->passo(static fn ($v) => Texto::limpar($v, $multilinha));
    }

    public function toLowerCase(): self
    {
        return $this->passo(static fn ($v) => mb_strtolower($v, 'UTF-8'));
    }

    public function toUpperCase(): self
    {
        return $this->passo(static fn ($v) => mb_strtoupper($v, 'UTF-8'));
    }

    /** Texto: tamanho mínimo; número: valor mínimo; lista: itens mínimos. */
    public function min(int|float $n, ?string $msg = null): self
    {
        $tipo = $this->tipo;
        return $this->passo(static function ($v) use ($n, $msg, $tipo) {
            if ($tipo === 'string' && mb_strlen($v, 'UTF-8') < $n) {
                throw new FalhaV($msg ?? ($n <= 1 ? 'obrigatório' : "deve ter pelo menos {$n} caracteres"));
            }
            if ($tipo === 'number' && $v < $n) {
                throw new FalhaV($msg ?? "deve ser no mínimo {$n}");
            }
            if ($tipo === 'array' && count($v) < $n) {
                throw new FalhaV($msg ?? "deve ter pelo menos {$n} item(ns)");
            }
            return $v;
        });
    }

    public function max(int|float $n, ?string $msg = null): self
    {
        $tipo = $this->tipo;
        return $this->passo(static function ($v) use ($n, $msg, $tipo) {
            if ($tipo === 'string' && mb_strlen($v, 'UTF-8') > $n) {
                throw new FalhaV($msg ?? "deve ter no máximo {$n} caracteres");
            }
            if ($tipo === 'number' && $v > $n) {
                throw new FalhaV($msg ?? "deve ser no máximo {$n}");
            }
            if ($tipo === 'array' && count($v) > $n) {
                throw new FalhaV($msg ?? "deve ter no máximo {$n} itens");
            }
            return $v;
        });
    }

    public function length(int $n, ?string $msg = null): self
    {
        return $this->passo(static fn ($v) => mb_strlen($v, 'UTF-8') === $n ? $v : throw new FalhaV($msg ?? "deve ter {$n} caracteres"));
    }

    public function int(?string $msg = null): self
    {
        return $this->passo(static function ($v) use ($msg) {
            if (is_int($v)) {
                return $v;
            }
            if (is_float($v) && floor($v) === $v && abs($v) <= 9007199254740991) {
                return (int) $v;
            }
            throw new FalhaV($msg ?? 'esperado número inteiro');
        });
    }

    public function positive(?string $msg = null): self
    {
        return $this->passo(static fn ($v) => $v > 0 ? $v : throw new FalhaV($msg ?? 'deve ser maior que zero'));
    }

    public function nonnegative(?string $msg = null): self
    {
        return $this->passo(static fn ($v) => $v >= 0 ? $v : throw new FalhaV($msg ?? 'não pode ser negativo'));
    }

    public function regex(string $re, ?string $msg = null): self
    {
        return $this->passo(static fn ($v) => preg_match($re, $v) ? $v : throw new FalhaV($msg ?? 'formato inválido'));
    }

    public function uuid(?string $msg = null): self
    {
        // Minúsculas: o banco guarda CHAR(36) (o uuid do PostgreSQL normalizava sozinho).
        return $this->regex('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $msg ?? 'id inválido')
            ->transform(static fn ($v) => strtolower($v));
    }

    public function email(?string $msg = null): self
    {
        return $this->passo(static fn ($v) => filter_var($v, FILTER_VALIDATE_EMAIL) ? $v : throw new FalhaV($msg ?? 'e-mail inválido'));
    }

    public function url(?string $msg = null): self
    {
        return $this->passo(static fn ($v) => preg_match('#^https?://#i', $v) && filter_var($v, FILTER_VALIDATE_URL) ? $v : throw new FalhaV($msg ?? 'endereço inválido'));
    }

    /** ISO 8601 com fuso (z.iso.datetime({ offset: true })). */
    public function datetime(?string $msg = null): self
    {
        return $this->regex('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/', $msg ?? 'data e hora inválidas')
            ->refine(static fn ($v) => strtotime($v) !== false, $msg ?? 'data e hora inválidas');
    }

    /** 'AAAA-MM-DD' que existe no calendário (z.iso.date()). */
    public function date(?string $msg = null): self
    {
        return $this->passo(static function ($v) use ($msg) {
            if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $v, $m) || !checkdate((int) $m[2], (int) $m[3], (int) $m[1])) {
                throw new FalhaV($msg ?? 'data inválida');
            }
            return $v;
        });
    }

    public function refine(callable $fn, ?string $msg = null): self
    {
        return $this->passo(static fn ($v) => $fn($v) ? $v : throw new FalhaV($msg ?? 'valor inválido'));
    }

    public function transform(callable $fn): self
    {
        return $this->passo($fn);
    }

    // ------------------------------------------------------------------ execução

    /** Valida ou lança ErroHttp 400 'dados inválidos'. */
    public static function validar(self $schema, mixed $dado): mixed
    {
        $erros = [];
        $r = $schema->analisar($dado, '', $erros, true);
        if ($erros) {
            throw new ErroHttp(400, 'dados inválidos', $erros);
        }
        return $r;
    }

    /** Valida sem lançar: [ok, valor|erros]. */
    public static function tentar(self $schema, mixed $dado): array
    {
        $erros = [];
        $r = $schema->analisar($dado, '', $erros, true);
        return $erros ? [false, $erros] : [true, $r];
    }

    /** Representa "ausente" (undefined do JS) durante a análise. */
    public static function ausente(): object
    {
        static $a = null;
        return $a ??= new \stdClass();
    }

    /** @param list<array{campo:string,mensagem:string}> $erros */
    public function analisar(mixed $v, string $caminho, array &$erros, bool $presente): mixed
    {
        if (!$presente) {
            if ($this->temPadrao) {
                return $this->padrao;
            }
            if ($this->temCatch) {
                return $this->valorCatch;
            }
            if ($this->opcional) {
                return self::ausente();
            }
            $erros[] = ['campo' => $caminho, 'mensagem' => 'obrigatório'];
            return null;
        }
        if ($v === null) {
            if ($this->anulavel) {
                return null;
            }
            if ($this->temCatch) {
                return $this->valorCatch;
            }
            $erros[] = ['campo' => $caminho, 'mensagem' => 'obrigatório'];
            return null;
        }
        $antes = count($erros);
        try {
            $r = match ($this->tipo) {
                'object' => $this->analisarObjeto($v, $caminho, $erros),
                'array' => $this->analisarLista($v, $caminho, $erros),
                'union' => $this->analisarUniao($v, $caminho, $erros),
                'record' => $this->analisarRegistro($v, $caminho, $erros),
                default => $v,
            };
            if (count($erros) > $antes) {
                if ($this->temCatch) {
                    array_splice($erros, $antes);
                    return $this->valorCatch;
                }
                return null;
            }
            foreach ($this->passos as $p) {
                $r = $p($r);
            }
            return $r;
        } catch (FalhaV $f) {
            if ($this->temCatch) {
                return $this->valorCatch;
            }
            $erros[] = ['campo' => $caminho, 'mensagem' => $f->getMessage()];
            return null;
        }
    }

    private function analisarObjeto(mixed $v, string $caminho, array &$erros): array
    {
        if (!is_array($v) || ($v !== [] && array_is_list($v))) {
            throw new FalhaV($this->extra['msg'] ?? 'esperado objeto');
        }
        $saida = $this->extra['passthrough'] ? $v : [];
        foreach ($this->extra['forma'] as $chave => $schema) {
            $presente = array_key_exists($chave, $v);
            $r = $schema->analisar($presente ? $v[$chave] : null, $caminho === '' ? (string) $chave : "{$caminho}.{$chave}", $erros, $presente);
            if ($r === self::ausente()) {
                unset($saida[$chave]);
                continue;
            }
            $saida[$chave] = $r;
        }
        return $saida;
    }

    private function analisarLista(mixed $v, string $caminho, array &$erros): array
    {
        if (!is_array($v) || !array_is_list($v)) {
            throw new FalhaV($this->extra['msg'] ?? 'esperado lista');
        }
        $saida = [];
        foreach ($v as $i => $item) {
            $saida[] = $this->extra['item']->analisar($item, $caminho === '' ? (string) $i : "{$caminho}.{$i}", $erros, true);
        }
        return $saida;
    }

    private function analisarRegistro(mixed $v, string $caminho, array &$erros): array
    {
        if (!is_array($v) || ($v !== [] && array_is_list($v))) {
            throw new FalhaV('esperado objeto');
        }
        $saida = [];
        foreach ($v as $k => $item) {
            $saida[$k] = $this->extra['valor']->analisar($item, $caminho === '' ? (string) $k : "{$caminho}.{$k}", $erros, true);
        }
        return $saida;
    }

    private function analisarUniao(mixed $v, string $caminho, array &$erros): mixed
    {
        foreach ($this->extra['opcoes'] as $op) {
            $tmp = [];
            $r = $op->analisar($v, $caminho, $tmp, true);
            if (!$tmp) {
                return $r;
            }
        }
        throw new FalhaV($this->extra['msg'] ?? 'valor inválido');
    }

    private function passo(callable $fn): self
    {
        $c = clone $this;
        $c->passos[] = $fn;
        return $c;
    }

    private function comExtra(array $extra): self
    {
        $n = new self($this->tipo, $extra);
        $n->passos = $this->passos;
        $n->opcional = $this->opcional;
        $n->anulavel = $this->anulavel;
        $n->temPadrao = $this->temPadrao;
        $n->padrao = $this->padrao;
        $n->temCatch = $this->temCatch;
        $n->valorCatch = $this->valorCatch;
        return $n;
    }

    /** trim() do JS: tira espaços Unicode também (o trim do PHP só tira ASCII). */
    private static function aparar(string $s): string
    {
        return preg_replace('/^[\s\x{FEFF}\x{A0}]+|[\s\x{FEFF}\x{A0}]+$/u', '', $s) ?? $s;
    }
}

/** Falha interna de um passo da validação. */
final class FalhaV extends \RuntimeException
{
}
