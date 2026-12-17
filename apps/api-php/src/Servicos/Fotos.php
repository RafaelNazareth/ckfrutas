<?php
declare(strict_types=1);

namespace Frutas\Servicos;

/**
 * Foto do produto (migração 006) — cópia de apps/api/src/fotos.ts.
 * fotoUrl = '/api/loja/fotos/<foto_id>' se o produto tem foto enviada; senão o foto_url antigo; senão null.
 */
final class Fotos
{
    public const PREFIXO_URL = '/api/loja/fotos/';
    public const LIMITE_BYTES = 2 * 1024 * 1024;
    public const TIPOS = ['image/webp', 'image/jpeg', 'image/png'];

    public static function url(string $fotoId): string
    {
        return self::PREFIXO_URL . $fotoId;
    }

    /** Expressão SQL da fotoUrl (use `AS foto_url_tela` e leia com urlDaLinha). */
    public static function sql(string $alias): string
    {
        if (!preg_match('/^[a-z_][a-z0-9_]*$/i', $alias)) {
            throw new \LogicException('alias inválido');
        }
        return "CASE WHEN {$alias}.foto_id IS NOT NULL THEN CONCAT('" . self::PREFIXO_URL . "', {$alias}.foto_id) ELSE {$alias}.foto_url END";
    }

    public static function urlDaLinha(mixed $v): ?string
    {
        return is_string($v) && $v !== '' ? $v : null;
    }

    /** @return array{tipo:string, largura:?int, altura:?int}|null */
    public static function identificar(string $b): ?array
    {
        $n = strlen($b);
        if ($n >= 8 && substr($b, 0, 8) === "\x89PNG\r\n\x1a\n") {
            $ihdr = $n >= 24 && substr($b, 12, 4) === 'IHDR';
            return [
                'tipo' => 'image/png',
                'largura' => $ihdr ? self::positivo(unpack('N', substr($b, 16, 4))[1]) : null,
                'altura' => $ihdr ? self::positivo(unpack('N', substr($b, 20, 4))[1]) : null,
            ];
        }
        if ($n >= 3 && $b[0] === "\xff" && $b[1] === "\xd8" && $b[2] === "\xff") {
            return ['tipo' => 'image/jpeg'] + self::tamanhoJpeg($b);
        }
        if ($n >= 16 && substr($b, 0, 4) === 'RIFF' && substr($b, 8, 4) === 'WEBP') {
            $chunk = substr($b, 12, 4);
            if (!in_array($chunk, ['VP8 ', 'VP8L', 'VP8X'], true)) {
                return null;
            }
            return ['tipo' => 'image/webp'] + self::tamanhoWebp($b, $chunk);
        }
        return null;
    }

    private static function positivo(int $n): ?int
    {
        return $n > 0 && $n <= 2147483647 ? $n : null;
    }

    private static function u16be(string $b, int $i): int
    {
        return unpack('n', substr($b, $i, 2))[1];
    }

    private static function u16le(string $b, int $i): int
    {
        return unpack('v', substr($b, $i, 2))[1];
    }

    private static function tamanhoJpeg(string $b): array
    {
        $sem = ['largura' => null, 'altura' => null];
        $n = strlen($b);
        $i = 2;
        while ($i + 4 <= $n) {
            if ($b[$i] !== "\xff") {
                return $sem;
            }
            $m = ord($b[$i + 1]);
            if ($m === 0xff) {
                $i += 1;
                continue;
            }
            if ($m === 0xd8 || $m === 0x01 || ($m >= 0xd0 && $m <= 0xd7)) {
                $i += 2;
                continue;
            }
            if ($m === 0xd9 || $m === 0xda) {
                return $sem;
            }
            $tam = self::u16be($b, $i + 2);
            if ($m >= 0xc0 && $m <= 0xcf && $m !== 0xc4 && $m !== 0xc8 && $m !== 0xcc) {
                if ($i + 9 > $n) {
                    return $sem;
                }
                return ['altura' => self::positivo(self::u16be($b, $i + 5)), 'largura' => self::positivo(self::u16be($b, $i + 7))];
            }
            if ($tam < 2) {
                return $sem;
            }
            $i += 2 + $tam;
        }
        return $sem;
    }

    private static function tamanhoWebp(string $b, string $chunk): array
    {
        $sem = ['largura' => null, 'altura' => null];
        $d = 20;
        $n = strlen($b);
        if ($chunk === 'VP8 ') {
            if ($n < $d + 10 || $b[$d + 3] !== "\x9d" || $b[$d + 4] !== "\x01" || $b[$d + 5] !== "\x2a") {
                return $sem;
            }
            return ['largura' => self::positivo(self::u16le($b, $d + 6) & 0x3fff), 'altura' => self::positivo(self::u16le($b, $d + 8) & 0x3fff)];
        }
        if ($chunk === 'VP8L') {
            if ($n < $d + 5 || $b[$d] !== "\x2f") {
                return $sem;
            }
            $bits = unpack('V', substr($b, $d + 1, 4))[1];
            return ['largura' => ($bits & 0x3fff) + 1, 'altura' => (($bits >> 14) & 0x3fff) + 1];
        }
        if ($n < $d + 10) {
            return $sem;
        }
        $l = ord($b[$d + 4]) | (ord($b[$d + 5]) << 8) | (ord($b[$d + 6]) << 16);
        $a = ord($b[$d + 7]) | (ord($b[$d + 8]) << 8) | (ord($b[$d + 9]) << 16);
        return ['largura' => $l + 1, 'altura' => $a + 1];
    }
}
