<?php
declare(strict_types=1);

/**
 * Carregador de classes (sem Composer): Frutas\Nucleo\Banco → src/Nucleo/Banco.php.
 * A API roda em hospedagem compartilhada (HostGator, Plano M), então nada de dependência externa no núcleo.
 */
spl_autoload_register(static function (string $classe): void {
    $prefixo = 'Frutas\\';
    if (strncmp($classe, $prefixo, strlen($prefixo)) !== 0) {
        return;
    }
    $arquivo = __DIR__ . '/' . str_replace('\\', '/', substr($classe, strlen($prefixo))) . '.php';
    if (is_file($arquivo)) {
        require $arquivo;
    }
});
