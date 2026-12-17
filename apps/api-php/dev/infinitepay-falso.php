<?php
/**
 * InfinitePay FALSA, só para testes locais (php -S 127.0.0.1:8199 dev/infinitepay-falso.php).
 * Guarda os links em um arquivo; /payment_check responde paid=true só para transaction_nsu "pago-<order_nsu>".
 */
$arq = sys_get_temp_dir() . '/infinitepay-falso.json';
$dados = is_file($arq) ? (json_decode((string) file_get_contents($arq), true) ?: []) : [];
$corpo = json_decode((string) file_get_contents('php://input'), true) ?: [];
header('content-type: application/json');
$caminho = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if ($caminho === '/links') {
    $total = 0;
    foreach ($corpo['items'] ?? [] as $i) {
        $total += (int) $i['price'] * (int) $i['quantity'];
    }
    $slug = 'slug-' . substr(md5((string) ($corpo['order_nsu'] ?? '')), 0, 8);
    $dados[$corpo['order_nsu']] = ['slug' => $slug, 'total' => $total, 'pedido' => $corpo];
    file_put_contents($arq, json_encode($dados));
    echo json_encode(['url' => "https://checkout.infinitepay.io/{$corpo['handle']}/{$slug}"]);
    return;
}
if ($caminho === '/payment_check') {
    $l = $dados[$corpo['order_nsu'] ?? ''] ?? null;
    $ok = $l && ($corpo['slug'] ?? '') === $l['slug'] && ($corpo['transaction_nsu'] ?? '') === 'pago-' . $corpo['order_nsu'];
    echo json_encode(['success' => (bool) $l, 'paid' => $ok, 'amount' => $l['total'] ?? 0, 'paid_amount' => $l['total'] ?? 0, 'installments' => 1, 'capture_method' => 'pix']);
    return;
}
http_response_code(404);
echo '{}';
