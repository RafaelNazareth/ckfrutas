<?php
declare(strict_types=1);

namespace Frutas\Dominio;

use Frutas\Nucleo\ErroValorInvalido;

/**
 * "Avise-me quando chegar" (IF-02) — cópia de packages/dominio/src/aviseMe.ts (a fonte continua lá),
 * mais situacaoNoSite de estoque.ts (usada para saber se o produto voltou).
 * PROVISÓRIO: texto do aceite (LGPD) e prazo de guarda dos números ainda não vistos pela cliente.
 */
final class AviseMe
{
    public const MAXIMO_NOME = 60;

    /** Telefone BR com DDD, só dígitos e sem o 55 (10 dígitos fixo 2–5, 11 celular com 9). */
    public static function normalizarWhatsAppBr(mixed $texto): string
    {
        $d = (string) preg_replace('/\D/', '', (string) ($texto ?? ''));
        if ((strlen($d) === 12 || strlen($d) === 13) && str_starts_with($d, '55')) {
            $d = substr($d, 2);
        }
        $erro = static fn () => new ErroValorInvalido('informe o WhatsApp com DDD, ex.: (11) 98888-7777');
        if (strlen($d) !== 10 && strlen($d) !== 11) {
            throw $erro();
        }
        if ($d[0] === '0' || $d[1] === '0') {
            throw $erro();
        }
        if (strlen($d) === 11 && $d[2] !== '9') {
            throw $erro();
        }
        if (strlen($d) === 10 && !str_contains('2345', $d[2])) {
            throw $erro();
        }
        if (preg_match('/^(\d)\1+$/', substr($d, 2))) {
            throw $erro();
        }
        return $d;
    }

    /** @return array{produtoId:string, nome:string, whatsapp:string} */
    public static function validarPedido(mixed $corpo): array
    {
        if (!is_array($corpo)) {
            throw new ErroValorInvalido('pedido de aviso inválido');
        }
        if (($corpo['aceite'] ?? null) !== true) {
            throw new ErroValorInvalido('marque que concorda em receber este aviso no WhatsApp');
        }
        $p = $corpo['produtoId'] ?? null;
        if (!is_string($p) || $p === '' || mb_strlen($p, 'UTF-8') > 64) {
            throw new ErroValorInvalido('produto inválido');
        }
        // Texto::limpar: sem controles nem marcas invisíveis/de direção (achado injecao-06-residual-2); só elas → vazio → 400.
        $nome = is_string($corpo['nome'] ?? null)
            ? trim((string) preg_replace('/\s+/u', ' ', \Frutas\Nucleo\Texto::limpar($corpo['nome'])))
            : '';
        if ($nome === '' || !preg_match('/[\p{L}\p{N}]/u', $nome)) {
            throw new ErroValorInvalido('informe o nome');
        }
        if (mb_strlen($nome, 'UTF-8') > self::MAXIMO_NOME) {
            throw new ErroValorInvalido('nome muito longo (até ' . self::MAXIMO_NOME . ' letras)');
        }
        // O nome entra na mensagem que a loja manda: nada de link ou "<>".
        if (preg_match('/https?:|www\.|[<>]/i', $nome)) {
            throw new ErroValorInvalido('informe só o nome');
        }
        if (!is_string($corpo['whatsapp'] ?? null)) {
            throw new ErroValorInvalido('informe o WhatsApp com DDD, ex.: (11) 98888-7777');
        }
        return ['produtoId' => $p, 'nome' => $nome, 'whatsapp' => self::normalizarWhatsAppBr($corpo['whatsapp'])];
    }

    /** situacaoNoSite(...).rotulo de packages/dominio/src/estoque.ts: 'DISPONIVEL' | 'ESGOTADO'. */
    public static function rotuloNoSite(int $saldo, int $reservado, int $margemSeguranca, bool $esgotadoManual, bool $vendidoOnline): string
    {
        if (!$vendidoOnline || $esgotadoManual) {
            return 'ESGOTADO';
        }
        return max(0, $saldo - $reservado - $margemSeguranca) > 0 ? 'DISPONIVEL' : 'ESGOTADO';
    }
}
