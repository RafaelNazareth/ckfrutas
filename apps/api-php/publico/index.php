<?php
declare(strict_types=1);

/**
 * Ponto de entrada da API (todas as rotas /api/*). No HostGator o .htaccess desta pasta manda tudo para cá.
 * A configuração (senha do banco etc.) fica FORA da pasta pública: ver config.exemplo.php e docs/DEPLOY_HOSTGATOR.md.
 */
$raiz = getenv('FRUTAS_RAIZ') ?: dirname(__DIR__);
require $raiz . '/src/autoload.php';

$arquivoConfig = getenv('FRUTAS_CONFIG') ?: ($raiz . '/config.php');
if (!is_file($arquivoConfig)) {
    http_response_code(500);
    header('content-type: application/json; charset=utf-8');
    echo '{"erro":"API sem configuração (config.php)"}';
    exit;
}
$config = require $arquivoConfig;
date_default_timezone_set('UTC');
ini_set('display_errors', '0');

(new Frutas\Nucleo\App($config))->atender();
