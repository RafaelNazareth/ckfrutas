<?php
declare(strict_types=1);

namespace Frutas\Fiscal;

/** Fábrica do emissor de NFC-e (emissorPorNome / segredosFiscaisConfigurados de apps/api/src/fiscal/emissor.ts). */
final class Emissores
{
    public const DISPONIVEIS = ['teste'];

    /** Escolhe o emissor pela configuração 'fiscalEmissor' (padrão: teste). Valor desconhecido = erro. */
    public static function porNome(?string $nome): EmissorFiscal
    {
        $n = strtolower(trim((string) $nome)) ?: 'teste';
        return match ($n) {
            'teste' => new EmissorTeste(),
            // 'sefaz' => new EmissorSefaz($config['fiscal']),  ← emissor direto (NFePHP sped-nfe); ver EmissorFiscal.php
            default => throw new \RuntimeException('FISCAL_EMISSOR desconhecido: "' . $nome . '". Valores aceitos: ' . implode(', ', self::DISPONIVEIS) . '.'),
        };
    }

    /**
     * Segredos do servidor: só "tem ou não tem" (o valor nunca sai daqui nem vai para o banco).
     * Lidos de $config['fiscal'] = ['csc' => ..., 'certificadoArquivo' => ..., 'certificadoSenha' => ...,
     * 'certificadoNoProvedor' => true (opcional, A1 enviado no painel de um provedor)]. Ausência = não configurado.
     * @return array{cscConfigurado:bool,certificadoConfigurado:bool}
     */
    public static function segredosConfigurados(array $config): array
    {
        $f = is_array($config['fiscal'] ?? null) ? $config['fiscal'] : [];
        $texto = static fn ($v) => is_string($v) && trim($v) !== '';
        $arquivo = $f['certificadoArquivo'] ?? null;
        return [
            'cscConfigurado' => $texto($f['csc'] ?? null),
            'certificadoConfigurado' => ($texto($arquivo) && is_readable($arquivo)) || ($f['certificadoNoProvedor'] ?? false) === true,
        ];
    }
}
