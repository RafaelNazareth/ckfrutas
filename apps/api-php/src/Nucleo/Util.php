<?php
declare(strict_types=1);

namespace Frutas\Nucleo;

/** Utilidades (equivale a apps/api/src/util.ts). */
final class Util
{
    /** UUID v7 (ordenável no tempo), doc 10 §10.1. */
    public static function uuidv7(): string
    {
        $b = random_bytes(16);
        $ms = (int) floor(microtime(true) * 1000);
        for ($i = 0; $i < 6; $i++) {
            $b[$i] = chr(($ms >> (8 * (5 - $i))) & 0xff);
        }
        $b[6] = chr((ord($b[6]) & 0x0f) | 0x70);
        $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
        $h = bin2hex($b);
        return substr($h, 0, 8) . '-' . substr($h, 8, 4) . '-' . substr($h, 12, 4) . '-' . substr($h, 16, 4) . '-' . substr($h, 20);
    }

    /**
     * Hash de senha. A API em Node usava scrypt; no PHP usamos password_hash (bcrypt por padrão, que já guarda o sal
     * e o custo dentro do texto). Nunca guardar a senha em texto.
     */
    public static function gerarHashSenha(string $senha): string
    {
        return password_hash($senha, PASSWORD_DEFAULT);
    }

    public static function conferirSenha(string $senha, string $armazenado): bool
    {
        if (str_starts_with($armazenado, 'scrypt$')) {
            self::gastarTempoDeSenha($senha);
            return false; // hash da API antiga em Node: a ADMIN redefine a senha (o sistema ainda não foi para produção)
        }
        return password_verify($senha, $armazenado);
    }

    /**
     * Gasta o mesmo tempo de conferir uma senha (um bcrypt com o custo padrão desta versão do PHP), sem conferir nada.
     * Usado quando o login não existe: senão a resposta rápida revela quais logins existem (achado auth-01).
     */
    public static function gastarTempoDeSenha(string $senha): void
    {
        password_hash($senha, PASSWORD_DEFAULT);
    }

    public static function gerarToken(): string
    {
        return rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
    }

    public static function hashToken(string $token): string
    {
        return hash('sha256', $token);
    }

    /** Data mais antiga aceita num lançamento (fiado, compra): antes disso é erro de digitação ou fraude (injecao-03). */
    public const LANCAMENTO_MAIS_ANTIGO = '2000-01-01T00:00:00Z';

    /**
     * Data/hora de um lançamento informada pelo usuário: ISO com fuso, não no futuro (> 5 min) e não antes de 2000.
     * PROVISÓRIO: a janela de retroação por perfil (ex.: OPERADOR só no ciclo atual do fiado) depende da cliente
     * (pergunta pendente — registrar no doc 16). Toda retroação fica rastreável: recebido_em/usuario_id gravam quando e quem.
     */
    public static function instanteLancamento(): V
    {
        return V::string()->datetime()
            ->refine(static fn ($v) => self::instante($v) !== null && self::instante($v)->getTimestamp() <= time() + 300, 'data no futuro não é permitida')
            ->refine(static fn ($v) => self::instante($v) !== null && self::instante($v) >= new \DateTimeImmutable(self::LANCAMENTO_MAIS_ANTIGO), 'data muito antiga (antes de 2000)');
    }

    /** Texto para LIKE ... ESCAPE '!': % e _ digitados valem como texto, não como curinga. */
    public static function semCuringas(string $s): string
    {
        return str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $s);
    }

    /** Agora em UTC com milissegundos. */
    public static function agora(): \DateTimeImmutable
    {
        return new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
    }

    /** Agora em ISO 8601 com Z (igual ao new Date().toISOString() do Node). */
    public static function agoraIso(): string
    {
        return self::agora()->format('Y-m-d\TH:i:s.v\Z');
    }

    /** Converte ISO 8601 (com fuso) para DateTimeImmutable UTC; null se inválido. */
    public static function instante(?string $iso): ?\DateTimeImmutable
    {
        if ($iso === null || $iso === '') {
            return null;
        }
        try {
            return (new \DateTimeImmutable($iso))->setTimezone(new \DateTimeZone('UTC'));
        } catch (\Throwable) {
            return null;
        }
    }

    /** Instante → ISO com Z e milissegundos. */
    public static function iso(\DateTimeInterface $d): string
    {
        return \DateTimeImmutable::createFromInterface($d)->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.v\Z');
    }

    /** Data local da loja (America/Sao_Paulo) 'AAAA-MM-DD' de um instante (dataLocal do domínio). */
    public static function dataLocal(\DateTimeInterface|string $instante): string
    {
        $d = is_string($instante) ? self::instante($instante) : \DateTimeImmutable::createFromInterface($instante);
        if ($d === null) {
            throw new ErroValorInvalido('data inválida: ' . (string) $instante);
        }
        return $d->setTimezone(new \DateTimeZone('America/Sao_Paulo'))->format('Y-m-d');
    }

    /** Soma dias a uma data local 'AAAA-MM-DD'. */
    public static function somarDias(string $data, int $dias): string
    {
        $d = \DateTimeImmutable::createFromFormat('!Y-m-d', $data, new \DateTimeZone('UTC'));
        if ($d === false || $d->format('Y-m-d') !== $data) {
            throw new ErroValorInvalido("data inválida: {$data}");
        }
        return $d->modify(($dias >= 0 ? '+' : '') . $dias . ' days')->format('Y-m-d');
    }

    /** Dia da semana: 0 = domingo … 6 = sábado. */
    public static function diaDaSemana(string $data): int
    {
        $d = \DateTimeImmutable::createFromFormat('!Y-m-d', $data, new \DateTimeZone('UTC'));
        if ($d === false || $d->format('Y-m-d') !== $data) {
            throw new ErroValorInvalido("data inválida: {$data}");
        }
        return (int) $d->format('w');
    }

    /**
     * Início (inclusive) de uma data local em UTC, para filtrar DATETIME do banco:
     * '2026-12-17' → '2026-12-17 03:00:00.000' (São Paulo é UTC-3 sem horário de verão desde 2019).
     */
    public static function inicioDoDiaUtc(string $data): string
    {
        $d = new \DateTimeImmutable($data . ' 00:00:00', new \DateTimeZone('America/Sao_Paulo'));
        return Banco::paraBanco($d);
    }

    /** Número inteiro seguro vindo de qualquer lugar (equivale a num() do banco.ts). */
    public static function num(mixed $v): int|float
    {
        if ($v === null) {
            return 0;
        }
        if (is_bool($v)) {
            return $v ? 1 : 0;
        }
        if (is_int($v) || is_float($v)) {
            return $v;
        }
        if (is_numeric($v)) {
            return str_contains((string) $v, '.') ? (float) $v : (int) $v;
        }
        throw new \UnexpectedValueException('valor numérico inválido vindo do banco: ' . (string) $v);
    }

    /** Formata centavos como "R$ 1.234,56" (formatarReais do domínio). */
    public static function formatarReais(int $centavos): string
    {
        $neg = $centavos < 0;
        $abs = abs($centavos);
        $s = 'R$ ' . number_format(intdiv($abs, 100), 0, ',', '.') . ',' . str_pad((string) ($abs % 100), 2, '0', STR_PAD_LEFT);
        return $neg ? '-' . $s : $s;
    }

    /**
     * Chave do endereço de quem pede, para os FREIOS (pedido do site, login, avise-me, cupom). Achado loja-01-residual-2:
     * um provedor entrega a cada cliente IPv6 um bloco /64 inteiro (2^64 endereços), então contar por endereço exato
     * não freia nada. IPv6 → o /64 (ex.: "2001:db8:1:2::/64"); IPv4 (e IPv4 escrito como IPv6, "::ffff:a.b.c.d") → o
     * próprio endereço. O que não for IP válido volta como veio (cortado em 64).
     */
    public static function chaveIp(string $ip): string
    {
        $ip = trim($ip);
        $bin = filter_var($ip, FILTER_VALIDATE_IP) !== false ? @inet_pton($ip) : false;
        if ($bin === false) {
            return mb_substr($ip, 0, 64, 'UTF-8');
        }
        if (strlen($bin) === 4) {
            return (string) inet_ntop($bin);
        }
        if (str_starts_with($bin, str_repeat("\0", 10) . "\xff\xff")) {
            return (string) inet_ntop(substr($bin, 12));
        }
        return inet_ntop(substr($bin, 0, 8) . str_repeat("\0", 8)) . '/64';
    }
}
