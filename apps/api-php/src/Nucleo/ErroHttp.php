<?php
declare(strict_types=1);

namespace Frutas\Nucleo;

/** Erro com status HTTP (mesmo papel do ErroHttp de apps/api/src/http.ts). Vira { erro, detalhes }. */
class ErroHttp extends \RuntimeException
{
    public function __construct(
        public readonly int $status,
        string $mensagem,
        public readonly mixed $detalhes = null,
        /** Cabeçalhos extras na resposta (ex.: retry-after). */
        public readonly array $cabecalhos = [],
    ) {
        parent::__construct($mensagem);
    }
}
