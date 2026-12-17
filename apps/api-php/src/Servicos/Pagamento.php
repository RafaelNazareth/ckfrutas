<?php
declare(strict_types=1);

namespace Frutas\Servicos;

/**
 * Dados FIXOS do gateway escolhido em config['pagamentoGateway'] (apps/api/src/pagamento/gateway.ts).
 * A criação/consulta de cobrança fica em src/Pagamento/* (grupo Loja). Valor desconhecido = erro.
 */
final class Pagamento
{
    public const DISPONIVEIS = ['simulado', 'pix-manual', 'infinitepay'];
    /** PRAZO_RESERVA_MINUTOS do domínio (pedidoOnline.ts). */
    public const PRAZO_RESERVA_PADRAO = 30;

    public static function nome(array $config): string
    {
        $n = strtolower(trim((string) ($config['pagamentoGateway'] ?? ''))) ?: 'simulado';
        if (!in_array($n, self::DISPONIVEIS, true)) {
            throw new \RuntimeException("pagamentoGateway desconhecido: \"{$n}\". Valores aceitos: " . implode(', ', self::DISPONIVEIS) . '.');
        }
        return $n;
    }

    /** @return list<string> formas que o site pode oferecer */
    public static function formasAceitas(array $config): array
    {
        return self::nome($config) === 'pix-manual' ? ['PIX'] : ['PIX', 'CARTAO'];
    }

    public static function prazoReservaMinutos(array $config): int
    {
        // InfinitePay: o cliente sai do site para pagar (Pix ou cartão); 60 min dá folga para voltar.
        return in_array(self::nome($config), ['pix-manual', 'infinitepay'], true) ? 60 : self::PRAZO_RESERVA_PADRAO;
    }

    public static function confirmacaoManual(array $config): bool
    {
        return self::nome($config) === 'pix-manual';
    }

    public static function simulado(array $config): bool
    {
        return self::nome($config) === 'simulado';
    }
}
