<?php
declare(strict_types=1);

namespace Frutas\Nucleo;

/**
 * Freios contra abuso, guardados NO BANCO (migração 016): no PHP cada requisição começa do zero, então a contagem
 * que a API em Node guardava em memória (limiteLogin.ts / limiteTaxa.ts) fica nas tabelas limite_evento/limite_bloqueio.
 *
 * - Senha errada: 5 erros no mesmo login VINDOS DO MESMO IP em 15 min → esse par (login, IP) bloqueado 15 min;
 *   20 erros do mesmo IP (qualquer login) → IP bloqueado 15 min. Acerto zera a contagem do par.
 *   Antes (até 17/12/2026) o bloqueio de 5 era só pelo login, de qualquer lugar: qualquer anônimo que soubesse o
 *   login (ex.: "ketlyn") trancava a dona fora do sistema com 5 requisições a cada 15 min (achados auth-02/infra-02).
 *   Contra adivinhação distribuída (muitos IPs no mesmo login) fica um ATRASO, sem negar a senha certa:
 *   com 10+ erros no login em 15 min, cada tentativa nesse login espera ~1 s (além do bcrypt).
 * - Taxa: no máximo N pedidos por janela para uma chave (ex.: IP no "avise-me").
 * - O IP dos freios de login é a chave Util::chaveIp (IPv6 agrupado no /64; achado loja-01-residual-2): sem isso
 *   quem tem um bloco IPv6 troca de endereço a cada tentativa e nunca é bloqueado.
 */
final class Limites
{
    private const JANELA_S = 15 * 60;
    private const BLOQUEIO_S = 15 * 60;
    private const MAX_POR_PAR = 5;
    private const MAX_POR_IP = 20;
    /** Erros no mesmo login (de qualquer IP) a partir dos quais cada tentativa nesse login é atrasada. */
    private const ERROS_PARA_ATRASAR = 10;
    private const ATRASO_US = 1_000_000;

    public function __construct(private readonly Banco $banco)
    {
    }

    /** Até quando (timestamp unix) o par (login, IP) ou o IP está bloqueado, ou null. */
    public function loginBloqueadoAte(string $login, string $ip): ?int
    {
        $ip = Util::chaveIp($ip);
        $l = $this->banco->uma(
            "SELECT MAX(ate) AS ate FROM limite_bloqueio
              WHERE ((tipo = 'login_par' AND chave = ?) OR (tipo = 'login_ip' AND chave = ?)) AND ate > NOW(3)",
            [self::par($login, $ip), $ip],
        );
        if (!$l || $l['ate'] === null) {
            return null;
        }
        return (int) floor(strtotime($l['ate']));
    }

    /**
     * Atraso progressivo contra adivinhação distribuída: se o login já levou muitos erros na janela (de qualquer IP),
     * segura a resposta ~1 s. Não bloqueia: a senha certa continua entrando.
     */
    public function atrasarSeAlvo(string $login): void
    {
        $n = $this->banco->uma(
            "SELECT COUNT(*) AS n FROM limite_evento WHERE tipo = 'login' AND chave = ? AND ocorrido_em > NOW(3) - INTERVAL ? SECOND",
            [self::chave($login), self::JANELA_S],
        );
        if ((int) ($n['n'] ?? 0) >= self::ERROS_PARA_ATRASAR) {
            usleep(self::ATRASO_US);
        }
    }

    public function loginFalhou(string $login, string $ip): void
    {
        $ip = Util::chaveIp($ip);
        $this->contar('login_par', self::par($login, $ip), self::MAX_POR_PAR);
        $this->contar('login_ip', $ip, self::MAX_POR_IP);
        // Só contagem (para o atraso), sem bloqueio duro por login.
        $this->banco->executar("INSERT INTO limite_evento (tipo, chave, ocorrido_em) VALUES ('login', ?, NOW(3))", [self::chave($login)]);
        $this->limparVencidos();
    }

    public function loginAcertou(string $login, string $ip): void
    {
        $ip = Util::chaveIp($ip);
        $this->banco->executar("DELETE FROM limite_evento WHERE tipo = 'login_par' AND chave = ?", [self::par($login, $ip)]);
        $this->banco->executar("DELETE FROM limite_bloqueio WHERE tipo = 'login_par' AND chave = ?", [self::par($login, $ip)]);
    }

    /**
     * Conta um pedido na chave e diz se pode seguir.
     * @return array{permitido: bool, esperarSegundos?: int}
     */
    public function registrar(string $tipo, string $chave, int $maximo, int $janelaS): array
    {
        $janela = $this->banco->query(
            'SELECT ocorrido_em FROM limite_evento WHERE tipo = ? AND chave = ? AND ocorrido_em > NOW(3) - INTERVAL ? SECOND ORDER BY ocorrido_em',
            [$tipo, $chave, $janelaS],
        );
        if (count($janela) >= $maximo) {
            $primeiro = strtotime($janela[0]['ocorrido_em']);
            return ['permitido' => false, 'esperarSegundos' => max(1, (int) ceil($primeiro + $janelaS - microtime(true)))];
        }
        $this->banco->executar('INSERT INTO limite_evento (tipo, chave, ocorrido_em) VALUES (?, ?, NOW(3))', [$tipo, $chave]);
        if (random_int(1, 50) === 1) {
            $this->limparVencidos();
        }
        return ['permitido' => true];
    }

    /**
     * Só confere (sem contar) se a chave já passou de N eventos na janela: segundos a esperar, ou null.
     * Par de anotar(): para contar só o que deu certo (ex.: pedido criado).
     */
    public function excedido(string $tipo, string $chave, int $maximo, int $janelaS): ?int
    {
        $janela = $this->banco->query(
            'SELECT ocorrido_em FROM limite_evento WHERE tipo = ? AND chave = ? AND ocorrido_em > NOW(3) - INTERVAL ? SECOND ORDER BY ocorrido_em',
            [$tipo, $chave, $janelaS],
        );
        if (count($janela) < $maximo) {
            return null;
        }
        $primeiro = strtotime($janela[count($janela) - $maximo]['ocorrido_em']);
        return max(1, (int) ceil($primeiro + $janelaS - microtime(true)));
    }

    public function anotar(string $tipo, string $chave): void
    {
        $this->banco->executar('INSERT INTO limite_evento (tipo, chave, ocorrido_em) VALUES (?, ?, NOW(3))', [$tipo, $chave]);
        if (random_int(1, 50) === 1) {
            $this->limparVencidos();
        }
    }

    private function contar(string $tipo, string $chave, int $maximo): void
    {
        $this->banco->executar('INSERT INTO limite_evento (tipo, chave, ocorrido_em) VALUES (?, ?, NOW(3))', [$tipo, $chave]);
        $n = $this->banco->uma(
            'SELECT COUNT(*) AS n FROM limite_evento WHERE tipo = ? AND chave = ? AND ocorrido_em > NOW(3) - INTERVAL ? SECOND',
            [$tipo, $chave, self::JANELA_S],
        );
        if ((int) ($n['n'] ?? 0) >= $maximo) {
            $this->banco->executar(
                'INSERT INTO limite_bloqueio (tipo, chave, ate) VALUES (?, ?, NOW(3) + INTERVAL ? SECOND)
                 ON DUPLICATE KEY UPDATE ate = VALUES(ate)',
                [$tipo, $chave, self::BLOQUEIO_S],
            );
            $this->banco->executar('DELETE FROM limite_evento WHERE tipo = ? AND chave = ?', [$tipo, $chave]);
        }
    }

    private function limparVencidos(): void
    {
        $this->banco->executar('DELETE FROM limite_evento WHERE ocorrido_em < NOW(3) - INTERVAL 1 DAY');
        $this->banco->executar('DELETE FROM limite_bloqueio WHERE ate < NOW(3)');
    }

    private static function chave(string $login): string
    {
        return mb_strtolower(trim($login), 'UTF-8');
    }

    /** Chave do par (login, IP); cortada para caber na coluna (191). */
    private static function par(string $login, string $ip): string
    {
        return mb_substr(self::chave($login), 0, 120, 'UTF-8') . '|' . $ip;
    }
}
