<?php
declare(strict_types=1);

namespace Frutas\Dominio;

use Frutas\Nucleo\ErroValorInvalido;

/** Unidades e estoque mínimo (cópia de packages/dominio/src/{unidades,estoque}.ts; a fonte continua lá). */
final class EstoqueReposicao
{
    /** Lista final pendente (Q-002). */
    public const UNIDADES = [
        'UN' => ['rotulo' => 'unidade', 'abreviacao' => 'un', 'fracionavel' => false],
        'KG' => ['rotulo' => 'quilo', 'abreviacao' => 'kg', 'fracionavel' => true],
        'BANDEJA' => ['rotulo' => 'bandeja', 'abreviacao' => 'bdj', 'fracionavel' => false],
        'CAIXA' => ['rotulo' => 'caixa', 'abreviacao' => 'cx', 'fracionavel' => false],
        'COPO' => ['rotulo' => 'copo', 'abreviacao' => 'copo', 'fracionavel' => false],
        'GARRAFA' => ['rotulo' => 'garrafa', 'abreviacao' => 'gf', 'fracionavel' => false],
        'DUZIA' => ['rotulo' => 'dúzia', 'abreviacao' => 'dz', 'fracionavel' => false],
    ];

    public static function ehUnidade(string $u): bool
    {
        return array_key_exists($u, self::UNIDADES);
    }

    public static function formatarQuantidade(int $q): string
    {
        $inteiro = intdiv($q, 1000);
        $fracao = str_pad((string) abs($q % 1000), 3, '0', STR_PAD_LEFT);
        return ($q < 0 && $inteiro === 0 ? '-' : '') . $inteiro . ',' . $fracao;
    }

    public static function validarQuantidade(string $unidade, int $q): void
    {
        if ($q <= 0) {
            throw new ErroValorInvalido('a quantidade deve ser maior que zero');
        }
        if (!self::UNIDADES[$unidade]['fracionavel'] && $q % 1000 !== 0) {
            throw new ErroValorInvalido('"' . self::UNIDADES[$unidade]['rotulo'] . '" só aceita quantidade inteira (recebido ' . self::formatarQuantidade($q) . ')');
        }
    }

    public static function abaixoDoMinimo(int $saldo, ?int $minimo): bool
    {
        return $minimo !== null && $saldo <= $minimo;
    }

    public static function faltaParaMinimo(int $saldo, ?int $minimo): int
    {
        return $minimo === null ? 0 : max(0, $minimo - $saldo);
    }

    /** Produtos ativos com saldo <= mínimo, os mais longe do mínimo primeiro (depois, menor saldo). */
    public static function listaReposicao(array $produtos): array
    {
        $r = array_values(array_filter($produtos, static fn ($p) => $p['ativo'] && self::abaixoDoMinimo($p['saldoMilesimos'], $p['estoqueMinimoMilesimos'])));
        usort($r, static fn ($a, $b) => (self::faltaParaMinimo($b['saldoMilesimos'], $b['estoqueMinimoMilesimos']) - self::faltaParaMinimo($a['saldoMilesimos'], $a['estoqueMinimoMilesimos']))
            ?: ($a['saldoMilesimos'] - $b['saldoMilesimos']));
        return $r;
    }
}
