<?php
declare(strict_types=1);

namespace Frutas\Nucleo;

/** O COMMIT foi enviado mas a conexão caiu: não dá para saber se gravou (ver errosBanco.ts da API em Node). */
final class ErroCommitIncerto extends \RuntimeException
{
    public function __construct(\Throwable $original)
    {
        parent::__construct('resultado incerto: a conexão falhou durante o COMMIT (' . $original->getMessage() . ')', 0, $original);
    }
}
