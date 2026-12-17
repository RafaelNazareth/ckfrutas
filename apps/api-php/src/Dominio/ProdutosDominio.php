<?php
declare(strict_types=1);

namespace Frutas\Dominio;

use Frutas\Nucleo\ErroValorInvalido;

/**
 * Regras de produto usadas pelas rotas de Produtos — cópia de packages/dominio/src
 * (codigos.ts, unidades.ts, teclasCaixa.ts e parte de estoque.ts). A fonte continua lá.
 */
final class ProdutosDominio
{
    public const CODIGO_CURTO_MAX = 99_999;
    private const PREFIXO_LIVRINHO = '29';
    public const ICONE_CAIXA_MAX = 8;

    /** Unidades de venda (unidades.ts; lista final pendente Q-002). */
    public const UNIDADES = [
        'UN' => ['rotulo' => 'unidade', 'abreviacao' => 'un', 'fracionavel' => false],
        'KG' => ['rotulo' => 'quilo', 'abreviacao' => 'kg', 'fracionavel' => true],
        'BANDEJA' => ['rotulo' => 'bandeja', 'abreviacao' => 'bdj', 'fracionavel' => false],
        'CAIXA' => ['rotulo' => 'caixa', 'abreviacao' => 'cx', 'fracionavel' => false],
        'COPO' => ['rotulo' => 'copo', 'abreviacao' => 'copo', 'fracionavel' => false],
        'GARRAFA' => ['rotulo' => 'garrafa', 'abreviacao' => 'gf', 'fracionavel' => false],
        'DUZIA' => ['rotulo' => 'dúzia', 'abreviacao' => 'dz', 'fracionavel' => false],
    ];

    public static function ehUnidade(mixed $v): bool
    {
        return is_string($v) && array_key_exists($v, self::UNIDADES);
    }

    // ------------------------------------------------------------ códigos (codigos.ts)

    public static function digitoVerificadorEan(string $semDigito): int
    {
        if (!preg_match('/^\d+$/', $semDigito) || (strlen($semDigito) !== 12 && strlen($semDigito) !== 7)) {
            throw new ErroValorInvalido('EAN sem dígito deve ter 7 ou 12 dígitos');
        }
        $soma = 0;
        $n = strlen($semDigito);
        for ($i = 0; $i < $n; $i++) {
            $soma += (int) $semDigito[$n - 1 - $i] * ($i % 2 === 0 ? 3 : 1);
        }
        return (10 - ($soma % 10)) % 10;
    }

    public static function eanValido(mixed $codigo): bool
    {
        if (!is_string($codigo) || !preg_match('/^\d{8}$|^\d{13}$/D', $codigo)) {
            return false;
        }
        return self::digitoVerificadorEan(substr($codigo, 0, -1)) === (int) substr($codigo, -1);
    }

    public static function eanDoLivrinho(int $codigoCurto): string
    {
        if ($codigoCurto < 1 || $codigoCurto > self::CODIGO_CURTO_MAX) {
            throw new ErroValorInvalido('código curto deve estar entre 1 e ' . self::CODIGO_CURTO_MAX);
        }
        $base = self::PREFIXO_LIVRINHO . str_pad((string) $codigoCurto, 5, '0', STR_PAD_LEFT) . '00000';
        return $base . self::digitoVerificadorEan($base);
    }

    public static function codigoCurtoDoEan(string $ean): ?int
    {
        if (strlen($ean) !== 13 || !self::eanValido($ean)) {
            return null;
        }
        if (!str_starts_with($ean, self::PREFIXO_LIVRINHO) || substr($ean, 7, 5) !== '00000') {
            return null;
        }
        $c = (int) substr($ean, 2, 5);
        return $c >= 1 ? $c : null;
    }

    /** parseQuantidade (dinheiro.ts): "1,5" → 1500. */
    public static function parseQuantidade(string $texto): int
    {
        $limpo = preg_replace('/,/', '.', trim($texto), 1);
        if (!preg_match('/^\d+(\.\d{1,3})?$/D', $limpo)) {
            throw new ErroValorInvalido("quantidade inválida: \"{$texto}\"");
        }
        $partes = explode('.', $limpo);
        return (int) $partes[0] * 1000 + (int) substr(($partes[1] ?? '') . '000', 0, 3);
    }

    /** interpretarEntradaCaixa (codigos.ts). */
    public static function interpretarEntradaCaixa(string $bruto): array
    {
        $texto = self::aparar($bruto);
        if ($texto === '') {
            return ['tipo' => 'INVALIDA', 'motivo' => 'vazio'];
        }
        $quantidade = null;
        $codigo = $texto;
        if (preg_match('/^(\d+(?:[.,]\d{1,3})?)\s*[*xX]\s*(\S+)$/uD', $texto, $m)) {
            try {
                $quantidade = self::parseQuantidade($m[1]);
            } catch (ErroValorInvalido) {
                return ['tipo' => 'INVALIDA', 'motivo' => 'quantidade inválida'];
            }
            if ($quantidade <= 0) {
                return ['tipo' => 'INVALIDA', 'motivo' => 'quantidade deve ser maior que zero'];
            }
            $codigo = $m[2];
        }
        if (preg_match('/^\d+$/D', $codigo)) {
            $len = strlen($codigo);
            if ($len <= 5) {
                $n = (int) $codigo;
                if ($n < 1) {
                    return ['tipo' => 'INVALIDA', 'motivo' => 'código 0 não existe'];
                }
                return ['tipo' => 'CODIGO_CURTO', 'codigo' => $n, 'quantidade' => $quantidade];
            }
            if ($len === 8 || $len === 13) {
                if (!self::eanValido($codigo)) {
                    return ['tipo' => 'INVALIDA', 'motivo' => 'código de barras com dígito verificador inválido'];
                }
                $curto = self::codigoCurtoDoEan($codigo);
                if ($curto !== null) {
                    return ['tipo' => 'CODIGO_CURTO', 'codigo' => $curto, 'quantidade' => $quantidade];
                }
                return ['tipo' => 'EAN', 'codigo' => $codigo, 'quantidade' => $quantidade];
            }
            return ['tipo' => 'INVALIDA', 'motivo' => 'código numérico com tamanho desconhecido'];
        }
        if ($quantidade !== null) {
            return ['tipo' => 'INVALIDA', 'motivo' => 'use quantidade*código'];
        }
        return ['tipo' => 'BUSCA', 'termo' => $texto];
    }

    // ------------------------------------------------------------ teclas do caixa (teclasCaixa.ts)

    public static function iconeCaixaValido(mixed $icone): bool
    {
        if (!is_string($icone)) {
            return false;
        }
        $s = self::aparar($icone);
        $tam = self::tamanhoJs($s);
        // Sem controle nem marca invisível (U+202E etc.; ZWJ entre emojis vale) — achado injecao-06-residual-2.
        return $tam >= 1 && $tam <= self::ICONE_CAIXA_MAX && $s === $icone && !\Frutas\Nucleo\Texto::temInvisivel($icone);
    }

    /** Tamanho em unidades UTF-16 (o .length do JS). */
    private static function tamanhoJs(string $s): int
    {
        return intdiv(strlen(mb_convert_encoding($s, 'UTF-16LE', 'UTF-8')), 2);
    }

    /** trim() do JS (espaços Unicode e quebras de linha). */
    private static function aparar(string $s): string
    {
        return preg_replace('/^[\s\p{Zs}\x{FEFF}\x{2028}\x{2029}]+|[\s\p{Zs}\x{FEFF}\x{2028}\x{2029}]+$/u', '', $s) ?? $s;
    }

    // ------------------------------------------------------------ estoque (estoque.ts)

    /** @return array{disponivel:int, rotulo:string} */
    public static function situacaoNoSite(int $saldo, int $reservado, int $margem, bool $esgotadoManual, bool $vendidoOnline): array
    {
        if (!$vendidoOnline || $esgotadoManual) {
            return ['disponivel' => 0, 'rotulo' => 'ESGOTADO'];
        }
        $disp = max(0, $saldo - $reservado - $margem);
        return ['disponivel' => $disp, 'rotulo' => $disp > 0 ? 'DISPONIVEL' : 'ESGOTADO'];
    }

    public static function abaixoDoMinimo(int $saldo, ?int $minimo): bool
    {
        return $minimo !== null && $saldo <= $minimo;
    }

    public static function validarEstoqueMinimo(string $unidade, ?int $minimo): ?int
    {
        if ($minimo === null) {
            return null;
        }
        if ($minimo < 0) {
            throw new ErroValorInvalido('o estoque mínimo deve ser zero ou mais');
        }
        $u = self::UNIDADES[$unidade];
        if (!$u['fracionavel'] && $minimo % 1000 !== 0) {
            throw new ErroValorInvalido("o estoque mínimo de \"{$u['rotulo']}\" deve ser um número inteiro");
        }
        return $minimo;
    }
}
