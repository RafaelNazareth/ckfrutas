<?php
declare(strict_types=1);

/**
 * Aplica as migrações pendentes. Uso (local ou SSH): php ferramentas/migrar.php [caminho/config.php]
 * Sem SSH no HostGator: acesse publico/instalar.php uma vez (ver docs/DEPLOY_HOSTGATOR.md).
 */
$raiz = dirname(__DIR__);
require $raiz . '/src/autoload.php';
$config = require ($argv[1] ?? getenv('FRUTAS_CONFIG') ?: $raiz . '/config.php');
$banco = Frutas\Nucleo\Banco::conectar($config['banco']);
$novas = Frutas\Nucleo\Migrador::migrar($banco);
echo $novas ? 'migrações aplicadas: ' . implode(', ', $novas) . PHP_EOL : 'nada a aplicar' . PHP_EOL;
