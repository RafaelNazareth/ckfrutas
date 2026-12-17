<?php
declare(strict_types=1);

/**
 * Expira as reservas vencidas dos pedidos do site (AGUARDANDO_PAGAMENTO com reserva_ate no passado → EXPIRADO,
 * devolvendo o reservado ao estoque). A API já faz isso "preguiçosamente" ao ler o catálogo, ler/listar pedidos e
 * criar pedido; este script só garante que o estoque volte mesmo sem ninguém acessar.
 * Uso (cron do cPanel, ex. a cada 5 minutos): php /home/<conta>/api-frutas/ferramentas/expirar-reservas.php [config.php]
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
$raiz = dirname(__DIR__);
require $raiz . '/src/autoload.php';
date_default_timezone_set('UTC');
$config = require ($argv[1] ?? getenv('FRUTAS_CONFIG') ?: $raiz . '/config.php');
$banco = Frutas\Nucleo\Banco::conectar($config['banco']);
$n = Frutas\Servicos\LojaPedidosOnline::expirarReservasVencidas($banco);
// Silencioso quando não há nada (o cron do cPanel manda e-mail a cada saída); erros continuam aparecendo.
if ($n > 0 || in_array("--verbose", $argv, true)) {
    echo $n > 0 ? "pedidos expirados: {$n}" . PHP_EOL : "nada a expirar" . PHP_EOL;
}
