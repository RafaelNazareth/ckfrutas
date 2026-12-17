<?php
/** Configuração de DESENVOLVIMENTO/TESTE local (MariaDB portátil na porta 3307). Não serve para produção. */
return [
    'banco' => ['host' => '127.0.0.1', 'porta' => 3307, 'banco' => 'frutas_dev', 'usuario' => 'root', 'senha' => 'dev'],
    'pastaDados' => __DIR__ . '/dados-dev',
    'arquivoLog' => __DIR__ . '/dados-dev/api.log',
    'confiarProxy' => false,
    'prefixo' => '',
    'pagamentoGateway' => getenv('PAGAMENTO_GATEWAY') ?: 'simulado',
    'fiscalEmissor' => 'teste',
    // Servidor falso da InfinitePay (dev/infinitepay-falso.php) para testar o fluxo sem cobrar ninguém.
    'infinitepay' => ['handle' => 'loja-teste', 'urlLoja' => 'https://loja.exemplo.com.br', 'base' => 'http://127.0.0.1:8199'],
    'teste' => true,
];
