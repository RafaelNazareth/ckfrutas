<?php
// Instalação sem terminal (ver docs/DEPLOY_HOSTGATOR.md). APAGUE este arquivo depois de usar.
$raiz = dirname(__DIR__, 2) . '/frutas-api';
putenv('FRUTAS_RAIZ=' . $raiz);
require $raiz . '/publico/instalar.php';
