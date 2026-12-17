<?php
declare(strict_types=1);

namespace Frutas\Servicos;

use Frutas\Nucleo\Banco;
use Frutas\Nucleo\ErroValorInvalido;
use Frutas\Nucleo\Util;

/** Movimentação de estoque compartilhada (aplicarMovimentacao de rotas/estoque.ts + validarMovimentacao do domínio). */
final class Estoque
{
    public const TIPOS = ['ENTRADA', 'VENDA_BALCAO', 'VENDA_ATACADO', 'VENDA_ONLINE', 'CANCELAMENTO_VENDA', 'DEVOLUCAO', 'PERDA', 'AJUSTE'];

    public static function validar(string $tipo, int $delta): void
    {
        if (!in_array($tipo, self::TIPOS, true)) {
            throw new ErroValorInvalido("tipo de movimentação inválido: {$tipo}");
        }
        if ($delta === 0) {
            throw new ErroValorInvalido('a quantidade movimentada deve ser inteira e diferente de zero');
        }
        $positivo = in_array($tipo, ['ENTRADA', 'CANCELAMENTO_VENDA', 'DEVOLUCAO'], true);
        $negativo = str_starts_with($tipo, 'VENDA_') || $tipo === 'PERDA';
        if ($positivo && $delta < 0) {
            throw new ErroValorInvalido("{$tipo} deve aumentar o estoque");
        }
        if ($negativo && $delta > 0) {
            throw new ErroValorInvalido("{$tipo} deve diminuir o estoque");
        }
    }

    /**
     * Grava a movimentação e atualiza o saldo; devolve o saldo novo (milésimos). Chamar DENTRO de transação.
     * @param array{produtoId:string,tipo:string,deltaMilesimos:int,usuarioId:?string,custoUnitarioCentavos?:?int,
     *   motivo?:?string,origemTipo?:?string,origemId?:?string,ocorridoEm?:?\DateTimeInterface,dispositivoId?:?string,operacaoId?:?string} $m
     */
    public static function aplicarMovimentacao(Banco $tx, array $m): int
    {
        self::validar($m['tipo'], $m['deltaMilesimos']);
        $tx->executar(
            'INSERT INTO movimentacao_estoque (id, produto_id, tipo, delta_milesimos, custo_unitario_centavos, motivo,
                                               origem_tipo, origem_id, usuario_id, ocorrido_em, dispositivo_id, operacao_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, NOW(3)), ?, ?)',
            [
                Util::uuidv7(), $m['produtoId'], $m['tipo'], $m['deltaMilesimos'], $m['custoUnitarioCentavos'] ?? null,
                $m['motivo'] ?? null, $m['origemTipo'] ?? null, $m['origemId'] ?? null, $m['usuarioId'] ?? null,
                $m['ocorridoEm'] ?? null, $m['dispositivoId'] ?? null, $m['operacaoId'] ?? null,
            ],
        );
        $tx->executar(
            'INSERT INTO saldo_estoque (produto_id, quantidade_milesimos) VALUES (?, ?)
             ON DUPLICATE KEY UPDATE quantidade_milesimos = quantidade_milesimos + VALUES(quantidade_milesimos), atualizado_em = NOW(3)',
            [$m['produtoId'], $m['deltaMilesimos']],
        );
        $s = $tx->uma('SELECT quantidade_milesimos FROM saldo_estoque WHERE produto_id = ?', [$m['produtoId']]);
        return (int) ($s['quantidade_milesimos'] ?? 0);
    }

    /** Payload do caixa com os textos limpos (paraJsonb de rotas/vendas.ts): devolve o JSON pronto para LONGTEXT. */
    public static function paraJson(mixed $v): string
    {
        $limpar = static function ($x) use (&$limpar) {
            if (is_string($x)) {
                $x = str_replace("\0", "\u{FFFD}", $x);
                return mb_check_encoding($x, 'UTF-8') ? $x : mb_convert_encoding($x, 'UTF-8', 'UTF-8');
            }
            if (is_array($x)) {
                $s = [];
                foreach ($x as $k => $y) {
                    $s[is_string($k) ? str_replace("\0", "\u{FFFD}", $k) : $k] = $limpar($y);
                }
                return $s;
            }
            return $x;
        };
        $r = $limpar($v);
        return json_encode(is_array($r) && $r === [] && !array_is_list((array) $v) ? new \stdClass() : $r, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    }
}
