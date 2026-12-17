<?php
declare(strict_types=1);

/**
 * Cria um usuário. Uso: php ferramentas/criar-usuario.php --nome "Ketlyn" --login ketlyn --perfil ADMIN [--config caminho]
 * A senha vem da variável de ambiente SENHA (não fica no histórico do terminal) ou é perguntada.
 */
$raiz = dirname(__DIR__);
require $raiz . '/src/autoload.php';
$op = getopt('', ['nome:', 'login:', 'perfil:', 'config:']);
$config = require ($op['config'] ?? getenv('FRUTAS_CONFIG') ?: $raiz . '/config.php');
$senha = getenv('SENHA') ?: '';
if ($senha === '') {
    fwrite(STDOUT, 'Senha (mín. 8): ');
    $senha = trim((string) fgets(STDIN));
}
if (strlen($senha) < 8 || empty($op['nome']) || empty($op['login']) || !in_array($op['perfil'] ?? '', ['ADMIN', 'OPERADOR', 'CONSULTA'], true)) {
    fwrite(STDERR, "uso: SENHA=... php ferramentas/criar-usuario.php --nome N --login L --perfil ADMIN|OPERADOR|CONSULTA\n");
    exit(1);
}
$banco = Frutas\Nucleo\Banco::conectar($config['banco']);
$id = Frutas\Rotas\Usuarios::criarUsuario($banco, ['nome' => $op['nome'], 'login' => $op['login'], 'senha' => $senha, 'perfil' => $op['perfil']]);
echo "usuário criado: {$op['login']} ({$id})" . PHP_EOL;
