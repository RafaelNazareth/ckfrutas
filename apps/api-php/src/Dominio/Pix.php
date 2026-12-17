<?php
declare(strict_types=1);

namespace Frutas\Dominio;

use Frutas\Nucleo\ErroValorInvalido;

/** Pix pela chave da loja (BR Code) — cópia de packages/dominio/src/pix.ts. */
final class Pix
{
    public static function crc16(string $texto): string
    {
        $crc = 0xffff;
        $n = strlen($texto);
        for ($k = 0; $k < $n; $k++) {
            $crc ^= ord($texto[$k]) << 8;
            for ($i = 0; $i < 8; $i++) {
                $crc = ($crc & 0x8000) ? (($crc << 1) ^ 0x1021) & 0xffff : ($crc << 1) & 0xffff;
            }
        }
        return str_pad(strtoupper(dechex($crc)), 4, '0', STR_PAD_LEFT);
    }

    private static function dvOk(string $d, array $pesos): bool
    {
        if (preg_match('/^(\d)\1*$/', $d)) {
            return false;
        }
        $base = strlen($d) - count($pesos);
        foreach ($pesos as $n => $p) {
            $soma = 0;
            foreach ($p as $i => $peso) {
                $soma += $peso * (int) $d[$i];
            }
            $resto = $soma % 11;
            $dv = $resto < 2 ? 0 : 11 - $resto;
            if ($dv !== (int) $d[$base + $n]) {
                return false;
            }
        }
        return true;
    }

    public static function cpfValido(string $d): bool
    {
        return strlen($d) === 11 && self::dvOk($d, [[10, 9, 8, 7, 6, 5, 4, 3, 2], [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]]);
    }

    public static function cnpjValido(string $d): bool
    {
        return strlen($d) === 14 && self::dvOk($d, [[5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]]);
    }

    /** 'CPF' | 'CNPJ' | 'TELEFONE' | 'EMAIL' | 'ALEATORIA' | null */
    public static function tipoChave(string $chave): ?string
    {
        $t = trim($chave);
        if (preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $t)) {
            return 'ALEATORIA';
        }
        if (str_contains($t, '@')) {
            return preg_match('/^[^\s@]+@[^\s@]+\.[^\s@]+$/', $t) && mb_strlen($t) <= 77 ? 'EMAIL' : null;
        }
        if (!preg_match('#^[\d\s().+/-]+$#', $t)) {
            return null;
        }
        $d = preg_replace('/\D/', '', $t);
        $pareceTelefone = (bool) preg_match('/[(+]/', $t);
        if (!$pareceTelefone && self::cnpjValido($d)) {
            return 'CNPJ';
        }
        if (!$pareceTelefone && self::cpfValido($d)) {
            return 'CPF';
        }
        $nacional = strlen($d) >= 12 && str_starts_with($d, '55') ? substr($d, 2) : $d;
        if (strlen($nacional) === 10 || strlen($nacional) === 11) {
            return 'TELEFONE';
        }
        return null;
    }

    public static function normalizarChave(string $chave): string
    {
        $t = trim($chave);
        switch (self::tipoChave($chave)) {
            case 'CPF':
            case 'CNPJ':
                return preg_replace('/\D/', '', $t);
            case 'TELEFONE':
                $d = preg_replace('/\D/', '', $t);
                return '+55' . (strlen($d) >= 12 && str_starts_with($d, '55') ? substr($d, 2) : $d);
            case 'EMAIL':
            case 'ALEATORIA':
                return mb_strtolower($t);
            default:
                throw new ErroValorInvalido('chave Pix inválida: use CPF, CNPJ, telefone, e-mail ou chave aleatória');
        }
    }

    private static function textoEmv(string $texto, int $limite): string
    {
        if (class_exists(\Normalizer::class)) {
            $s = \Normalizer::normalize($texto, \Normalizer::FORM_D) ?: $texto;
            $s = preg_replace('/[\x{0300}-\x{036f}]/u', '', $s);
        } else {
            $s = (string) (iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $texto) ?: $texto); // hospedagem sem intl
        }
        $s = preg_replace('/[^A-Za-z0-9 ]/', ' ', $s);
        $s = trim(preg_replace('/\s+/', ' ', $s));
        return trim(substr($s, 0, $limite));
    }

    private static function campo(string $id, string $valor): string
    {
        if (strlen($valor) > 99) {
            throw new ErroValorInvalido("campo {$id} do Pix grande demais");
        }
        return $id . str_pad((string) strlen($valor), 2, '0', STR_PAD_LEFT) . $valor;
    }

    /** "Pix copia e cola" (o mesmo texto vira o QR). */
    public static function gerarBrCode(string $chave, string $nomeRecebedor, string $cidade, ?int $valorCentavos = null, ?string $txid = null): string
    {
        $chave = trim($chave);
        if ($chave === '') {
            throw new ErroValorInvalido('a loja ainda não cadastrou a chave Pix');
        }
        if ($valorCentavos !== null && $valorCentavos <= 0) {
            throw new ErroValorInvalido('valor do Pix inválido');
        }
        $nome = self::textoEmv($nomeRecebedor, 25);
        $cid = self::textoEmv($cidade, 15);
        if ($nome === '') {
            throw new ErroValorInvalido('informe o nome de quem recebe o Pix');
        }
        if ($cid === '') {
            throw new ErroValorInvalido('informe a cidade da loja');
        }
        $tx = $txid ? (substr((string) preg_replace('/[^A-Za-z0-9]/', '', $txid), 0, 25) ?: '***') : '***';
        $conta = self::campo('00', 'br.gov.bcb.pix') . self::campo('01', $chave);
        $corpo = self::campo('00', '01') . self::campo('26', $conta) . self::campo('52', '0000') . self::campo('53', '986')
            . ($valorCentavos !== null ? self::campo('54', number_format($valorCentavos / 100, 2, '.', '')) : '')
            . self::campo('58', 'BR') . self::campo('59', $nome) . self::campo('60', $cid)
            . self::campo('62', self::campo('05', $tx)) . '6304';
        return $corpo . self::crc16($corpo);
    }

    public static function txidDoPedido(int $numero): string
    {
        return substr("CKPEDIDO{$numero}", 0, 25);
    }
}
