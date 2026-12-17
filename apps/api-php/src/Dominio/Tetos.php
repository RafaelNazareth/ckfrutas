<?php
declare(strict_types=1);

namespace Frutas\Dominio;

/**
 * Tetos realistas para valores que chegam pela API (achado injecao-02, 17/12/2026).
 * Sem teto, uma compra com custo 9e18 estourava o inteiro: o total virava 0 em silêncio e o relatório de margem
 * passava a dar erro 500 para sempre (BIGINT out of range em custo × quantidade), sem poder apagar o registro.
 *
 * Com custo ≤ 1e8 e quantidade ≤ 1e9, custo × quantidade ≤ 1e17 (o BIGINT vai até ~9,2e18).
 */
final class Tetos
{
    /** R$ 100 milhões: o mesmo teto do preço/custo no cadastro de produto. */
    public const MAX_CENTAVOS = 100_000_000_00;
    /** 1 000 t (ou 1 milhão de unidades) em milésimos: o mesmo teto do estoque mínimo. */
    public const MAX_MILESIMOS = 1_000_000_000;
    /** R$ 1 milhão por kg/unidade na compra (custo unitário). */
    public const MAX_CUSTO_UNITARIO_CENTAVOS = 100_000_000;
    /** Usos de um cupom. */
    public const MAX_USOS = 1_000_000_000;
}
