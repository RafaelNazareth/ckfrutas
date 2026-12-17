<?php
declare(strict_types=1);

namespace Frutas\Nucleo;

/**
 * Resposta explícita (status/cabeçalhos/corpo). Uma rota pode simplesmente devolver um array (vira JSON 200),
 * ou devolver Resposta quando precisa de outro status, cabeçalhos ou conteúdo binário.
 */
final class Resposta
{
    /** @param array<string,string> $cabecalhos */
    public function __construct(
        public int $status = 200,
        public mixed $corpo = null,
        public array $cabecalhos = [],
        /** Corpo cru (binário/texto) já pronto; quando não-nulo, $corpo é ignorado. */
        public ?string $bruto = null,
    ) {
    }

    public static function json(mixed $corpo, int $status = 200, array $cabecalhos = []): self
    {
        return new self($status, $corpo, $cabecalhos);
    }

    public static function vazia(int $status = 204, array $cabecalhos = []): self
    {
        return new self($status, null, $cabecalhos, '');
    }

    public static function bruta(string $conteudo, string $tipo, int $status = 200, array $cabecalhos = []): self
    {
        return new self($status, null, ['content-type' => $tipo] + $cabecalhos, $conteudo);
    }

    public function cabecalho(string $nome, string $valor): self
    {
        $this->cabecalhos[strtolower($nome)] = $valor;
        return $this;
    }
}
