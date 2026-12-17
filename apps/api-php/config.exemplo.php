<?php
/**
 * Copie para config.php (fora da pasta pública no servidor) e preencha. NUNCA versionar o config.php.
 */
return [
    'banco' => [
        'host' => 'localhost',
        'porta' => 3306,
        'banco' => 'usuario_frutas',     // no cPanel: <usuário>_<nome>
        'usuario' => 'usuario_frutas',
        'senha' => 'TROCAR',
    ],
    // Pasta onde ficam as fotos enviadas pelo sistema e os XML das notas (fora do public_html, com escrita).
    'pastaDados' => __DIR__ . '/dados',
    // Arquivo de log de erros (fora do public_html).
    'arquivoLog' => __DIR__ . '/dados/api.log',
    // Atrás de proxy que manda X-Forwarded-For (ex.: Cloudflare): true. No HostGator direto: false.
    'confiarProxy' => false,
    // Prefixo do caminho quando a API não fica na raiz do domínio (normalmente vazio: as rotas já começam com /api).
    'prefixo' => '',
    // Gateway de pagamento do site: 'infinitepay' (Pix e crédito até 12x na página da InfinitePay, confirmação
    // automática), 'pix-manual' (QR Pix com a chave da loja + confirmação no painel) ou 'simulado' (demonstração).
    'pagamentoGateway' => 'infinitepay',
    // InfinitePay (Checkout Integrado): no app, ative "Habilitar checkout integrado".
    //  - handle: a InfiniteTag da conta, sem o "$".
    //  - urlLoja: endereço do site (https). O aviso de pagamento chega em <urlLoja>/api/loja/webhook/infinitepay.
    //  - apiKey: OPCIONAL (inchk_...; segredo, só aqui). Com ela o link aceita um pagamento só.
    'infinitepay' => [
        'handle' => 'TROCAR',
        'urlLoja' => 'https://TROCAR',
        'apiKey' => '',
    ],
    // Emissor de NFC-e: 'teste' (sem valor fiscal) até a cliente entregar certificado A1 + CSC (doc 34).
    'fiscalEmissor' => 'teste',
    // NUNCA true em produção: liga as rotas /api/_teste/* usadas pelos testes automáticos.
    'teste' => false,
];
