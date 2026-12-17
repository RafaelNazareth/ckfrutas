<?php
declare(strict_types=1);

/**
 * Instalação/atualização SEM terminal (cPanel sem SSH): aplica as migrações pendentes e, se ainda não houver
 * nenhum usuário, cria a primeira ADMIN.
 *
 * Segurança:
 * - Só funciona se config.php tiver 'tokenInstalacao' (texto longo e aleatório) e a URL trouxer ?token=<o mesmo>.
 * - A primeira ADMIN só é criada quando a tabela de usuários está VAZIA.
 * - Depois de instalar, APAGUE este arquivo do servidor (ou tire o 'tokenInstalacao' do config.php).
 */
$raiz = getenv('FRUTAS_RAIZ') ?: dirname(__DIR__);
require $raiz . '/src/autoload.php';
$config = require (getenv('FRUTAS_CONFIG') ?: $raiz . '/config.php');

header('content-type: text/html; charset=utf-8');
header('cache-control: no-store');
header('x-robots-tag: noindex');

$token = (string) ($config['tokenInstalacao'] ?? '');
$enviado = (string) ($_GET['token'] ?? $_POST['token'] ?? '');
if (strlen($token) < 24 || !hash_equals($token, $enviado)) {
    http_response_code(404);
    echo 'não encontrado';
    exit;
}

$h = static fn (string $s): string => htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
$mensagens = [];
try {
    $banco = Frutas\Nucleo\Banco::conectar($config['banco']);
    $novas = Frutas\Nucleo\Migrador::migrar($banco);
    $mensagens[] = $novas ? 'Migrações aplicadas: ' . implode(', ', $novas) : 'Banco já atualizado (nenhuma migração pendente).';
    $total = (int) ($banco->uma('SELECT COUNT(*) AS n FROM usuario')['n'] ?? 0);
    if ($total === 0 && $_SERVER['REQUEST_METHOD'] === 'POST') {
        $nome = trim((string) ($_POST['nome'] ?? ''));
        $login = strtolower(trim((string) ($_POST['login'] ?? '')));
        $senha = (string) ($_POST['senha'] ?? '');
        if ($nome === '' || !preg_match('/^[a-z0-9._-]{3,40}$/', $login) || strlen($senha) < 8) {
            $mensagens[] = 'Preencha nome, login (3 a 40 letras/números) e senha (mín. 8).';
        } else {
            Frutas\Rotas\Usuarios::criarUsuario($banco, ['nome' => $nome, 'login' => $login, 'senha' => $senha, 'perfil' => 'ADMIN']);
            $mensagens[] = "Administradora criada: {$login}. Agora APAGUE o arquivo instalar.php do servidor.";
            $total = 1;
        }
    }
} catch (Throwable $e) {
    $mensagens[] = 'Erro: ' . $e->getMessage();
    $total = -1;
}
?><!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Instalação CK Frutas</title>
<style>body{font:16px system-ui,sans-serif;max-width:560px;margin:40px auto;padding:0 16px}input{display:block;width:100%;padding:8px;margin:4px 0 12px}button{padding:10px 16px}</style>
</head><body>
<h1>Instalação</h1>
<?php foreach ($mensagens as $m): ?><p><?= $h($m) ?></p><?php endforeach; ?>
<?php if ($total === 0): ?>
<h2>Primeira administradora</h2>
<form method="post">
  <input type="hidden" name="token" value="<?= $h($enviado) ?>">
  <label>Nome <input name="nome" required></label>
  <label>Login <input name="login" required pattern="[a-z0-9._-]{3,40}"></label>
  <label>Senha (mín. 8) <input name="senha" type="password" required minlength="8"></label>
  <button>Criar</button>
</form>
<?php endif; ?>
</body></html>
