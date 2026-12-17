<?php
/**
 * Simula LOCALMENTE um site do HostGator (o que os .htaccess fazem), para testar o pacote montado:
 *   SITE_DIR=deploy/hostgator/saida/sistema_html php -c dev/php-dev.ini -S 127.0.0.1:8180 dev/servir-site.php
 * - /api/* → a API PHP (config de desenvolvimento);
 * - arquivo existente → servido como está;
 * - qualquer outro caminho → index.html (rotas do React).
 */
$site = getenv('SITE_DIR') ?: '';
$caminho = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/';
if (str_starts_with($caminho, '/api/') || $caminho === '/api') {
    putenv('FRUTAS_CONFIG=' . dirname(__DIR__) . '/config.dev.php');
    require dirname(__DIR__) . '/publico/index.php';
    return true;
}
$arquivo = realpath($site . $caminho);
if ($arquivo !== false && is_file($arquivo) && str_starts_with($arquivo, realpath($site))) {
    return false; // o servidor embutido serve o arquivo
}
header('content-type: text/html; charset=utf-8');
readfile($site . '/index.html');
return true;
