<?php
// Ponte: a API de verdade fica FORA da pasta pública (~/frutas-api), com config.php e dados protegidos.
// Esta pasta (public_html/api ou sistema_html/api) só tem este arquivo, o .htaccess e o instalar.php (temporário).
$raiz = dirname(__DIR__, 2) . '/frutas-api';
putenv('FRUTAS_RAIZ=' . $raiz);
require $raiz . '/publico/index.php';
