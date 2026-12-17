<?php
declare(strict_types=1);

namespace Frutas\Nucleo;

/** Estado do servidor que não deveria existir (cadastro corrompido…): responde 500 "erro interno". */
class ErroIntegridade extends \RuntimeException
{
}
