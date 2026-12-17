<?php
declare(strict_types=1);

namespace Frutas\Dominio;

use Frutas\Nucleo\ErroValorInvalido;

/**
 * Cupom de desconto do site — cópia de packages/dominio/src/cupom.ts (a fonte continua lá).
 * Percentual (1–90%) ou valor fixo, só sobre o SUBTOTAL; pedido mínimo, validade e limite de usos opcionais.
 * PROVISÓRIO: regras de promoção não foram combinadas com a cliente (IF-03 "sugestão não aprovada").
 *
 * Array do cupom (chaves camelCase do TS): codigo, tipo ('PERCENTUAL'|'VALOR'), valor, pedidoMinimoCentavos,
 * validoDe (AAAA-MM-DD|null), validoAte (AAAA-MM-DD|null), limiteUsos (int|null), ativo (bool).
 */
final class Cupom
{
    public static function normalizarCodigo(string $codigo): string
    {
        return (string) preg_replace('/[^A-Z0-9]/', '', mb_strtoupper($codigo, 'UTF-8'));
    }

    /** Desconto em centavos para este pedido, ou ErroValorInvalido com o motivo para mostrar ao comprador. */
    public static function aplicar(array $c, int $subtotalCentavos, string $hoje, int $usos): int
    {
        if (!$c['ativo']) {
            throw new ErroValorInvalido('este cupom não vale mais');
        }
        if (!empty($c['validoDe']) && $hoje < $c['validoDe']) {
            throw new ErroValorInvalido('este cupom ainda não começou a valer');
        }
        if (!empty($c['validoAte']) && $hoje > $c['validoAte']) {
            throw new ErroValorInvalido('este cupom venceu');
        }
        if ($c['limiteUsos'] !== null && $usos >= $c['limiteUsos']) {
            throw new ErroValorInvalido('este cupom já esgotou');
        }
        if ($subtotalCentavos < $c['pedidoMinimoCentavos']) {
            $reais = str_replace('.', ',', number_format($c['pedidoMinimoCentavos'] / 100, 2, '.', ''));
            throw new ErroValorInvalido("este cupom pede um pedido mínimo de R$ {$reais}");
        }
        $desconto = $c['tipo'] === 'PERCENTUAL' ? intdiv($subtotalCentavos * (int) $c['valor'], 100) : (int) $c['valor'];
        return max(0, min($desconto, $subtotalCentavos));
    }

    public static function validarNovo(array $c): array
    {
        $codigo = self::normalizarCodigo((string) $c['codigo']);
        if (strlen($codigo) < 3 || strlen($codigo) > 20) {
            throw new ErroValorInvalido('código do cupom: 3 a 20 letras ou números');
        }
        if ($c['tipo'] !== 'PERCENTUAL' && $c['tipo'] !== 'VALOR') {
            throw new ErroValorInvalido('tipo de cupom inválido');
        }
        if (!is_int($c['valor']) || $c['valor'] <= 0) {
            throw new ErroValorInvalido('informe o desconto');
        }
        if ($c['tipo'] === 'PERCENTUAL' && $c['valor'] > 90) {
            throw new ErroValorInvalido('desconto máximo de 90%');
        }
        if (!is_int($c['pedidoMinimoCentavos']) || $c['pedidoMinimoCentavos'] < 0) {
            throw new ErroValorInvalido('pedido mínimo inválido');
        }
        foreach ([$c['validoDe'], $c['validoAte']] as $d) {
            if ($d !== null && !preg_match('/^\d{4}-\d{2}-\d{2}$/', (string) $d)) {
                throw new ErroValorInvalido('data inválida');
            }
        }
        if ($c['validoDe'] && $c['validoAte'] && $c['validoDe'] > $c['validoAte']) {
            throw new ErroValorInvalido('a validade termina antes de começar');
        }
        if ($c['limiteUsos'] !== null && (!is_int($c['limiteUsos']) || $c['limiteUsos'] <= 0)) {
            throw new ErroValorInvalido('limite de usos inválido');
        }
        $c['codigo'] = $codigo;
        return $c;
    }
}
