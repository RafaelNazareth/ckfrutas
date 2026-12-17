<?php
declare(strict_types=1);

namespace Frutas\Pagamento;

/**
 * Checkout Integrado da InfinitePay (https://www.infinitepay.io/checkout-documentacao), conferido em 17/12/2026.
 *
 * - Criar link: POST https://api.checkout.infinitepay.io/links {handle, items[{quantity, price, description}],
 *   order_nsu, redirect_url, webhook_url, customer}. O cliente paga (Pix ou crédito até 12x) na página DELES:
 *   o cartão nunca passa por este servidor.
 * - O aviso (webhook) NÃO tem assinatura: só vale depois de POST /payment_check {handle, order_nsu,
 *   transaction_nsu, slug} responder paid=true (regra do projeto: webhook é só aviso).
 * - Sem ambiente de teste: o teste é uma compra real de R$ 1,00 (estornável no app).
 *
 * config['infinitepay'] = ['handle' => 'InfiniteTag sem $', 'apiKey' => opcional (inchk_...), 'urlLoja' => 'https://...'].
 * A chave de API (se houver) é segredo: só no config.php do servidor.
 */
final class InfinitePay
{
    public const BASE = 'https://api.checkout.infinitepay.io';

    /** Para os testes automáticos trocarem a chamada HTTP. @var null|callable(string,array):array */
    public static $http = null;

    public function __construct(private readonly array $cfg)
    {
    }

    public static function doConfig(array $config): self
    {
        $c = is_array($config['infinitepay'] ?? null) ? $config['infinitepay'] : [];
        $handle = ltrim(trim((string) ($c['handle'] ?? '')), '$');
        $urlLoja = rtrim(trim((string) ($c['urlLoja'] ?? ($config['urlLoja'] ?? ''))), '/');
        if ($handle === '' || !preg_match('#^https://#', $urlLoja)) {
            throw new \RuntimeException("config['infinitepay'] precisa de 'handle' e 'urlLoja' (https://)");
        }
        // 'base' só para testes (servidor falso local); em produção fica o endereço oficial.
        $base = !empty($config['teste']) && !empty($c['base']) ? rtrim((string) $c['base'], '/') : self::BASE;
        return new self(['handle' => $handle, 'apiKey' => trim((string) ($c['apiKey'] ?? '')), 'urlLoja' => $urlLoja, 'base' => $base]);
    }

    /** Endereço público do site (para o retorno e o aviso). */
    public function urlLoja(): string
    {
        return $this->cfg['urlLoja'];
    }

    /**
     * Cria o link de pagamento. Um item só com o total do pedido (já com taxa de entrega e desconto), para o valor
     * cobrado ser exatamente o do pedido. @return string URL da página de pagamento
     */
    public function criarLink(string $codigo, int $numero, int $totalCentavos, string $nomeCliente): string
    {
        $corpo = [
            'handle' => $this->cfg['handle'],
            'items' => [['quantity' => 1, 'price' => $totalCentavos, 'description' => "Pedido {$numero} - CK Frutas"]],
            'order_nsu' => $codigo,
            'redirect_url' => $this->cfg['urlLoja'] . '/api/loja/retorno/infinitepay',
            'webhook_url' => $this->cfg['urlLoja'] . '/api/loja/webhook/infinitepay',
            'customer' => ['name' => mb_substr($nomeCliente, 0, 120)],
        ];
        if ($this->cfg['apiKey'] !== '') {
            // Com chave: o link só aceita UM pagamento (sem ela, pagar duas vezes o mesmo link seria possível).
            $corpo['options'] = ['single_payment' => true];
        }
        $r = $this->chamar('/links', $corpo);
        $url = self::acharUrl($r);
        if ($url === null) {
            throw new \RuntimeException('InfinitePay não devolveu a URL do link: ' . mb_substr(json_encode($r) ?: '', 0, 300));
        }
        return $url;
    }

    /**
     * Fonte da verdade do pagamento. Só PAGO com paid=true E valor cobrado igual ao do pedido.
     * @return 'PAGO'|'PENDENTE'
     */
    public function conferir(string $codigo, string $transacao, string $slug, int $totalCentavos): string
    {
        if ($transacao === '' || $slug === '') {
            return 'PENDENTE';
        }
        $r = $this->chamar('/payment_check', [
            'handle' => $this->cfg['handle'],
            'order_nsu' => $codigo,
            'transaction_nsu' => $transacao,
            'slug' => $slug,
        ]);
        $pago = ($r['paid'] ?? false) === true && ($r['success'] ?? true) !== false;
        // amount = valor original do link; paid_amount pode ser maior (juros do parcelamento pagos pelo cliente).
        $valorOk = isset($r['amount']) && (int) $r['amount'] === $totalCentavos;
        return $pago && $valorOk ? 'PAGO' : 'PENDENTE';
    }

    /** A doc não mostra a resposta de /links: aceita os nomes prováveis e registra o resto no log se faltar. */
    private static function acharUrl(array $r): ?string
    {
        foreach (['url', 'link', 'checkout_url', 'payment_url', 'invoice_url'] as $k) {
            if (isset($r[$k]) && is_string($r[$k]) && preg_match('#^https://#', $r[$k])) {
                return $r[$k];
            }
        }
        foreach (['data', 'link', 'result'] as $k) {
            if (isset($r[$k]) && is_array($r[$k])) {
                $u = self::acharUrl($r[$k]);
                if ($u !== null) {
                    return $u;
                }
            }
        }
        return null;
    }

    private function chamar(string $caminho, array $corpo): array
    {
        if (self::$http !== null) {
            return (self::$http)($caminho, $corpo);
        }
        $cab = ['Content-Type: application/json', 'Accept: application/json'];
        if ($this->cfg['apiKey'] !== '') {
            $cab[] = 'X-Api-Key: ' . $this->cfg['apiKey'];
        }
        $ch = curl_init($this->cfg['base'] . $caminho);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode($corpo, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            CURLOPT_HTTPHEADER => $cab,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_TIMEOUT => 15,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS | (str_starts_with($this->cfg['base'], 'http://127.0.0.1') ? CURLPROTO_HTTP : 0),
        ]);
        $resp = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $erro = curl_error($ch);
        curl_close($ch);
        if ($resp === false) {
            throw new \RuntimeException("InfinitePay inacessível: {$erro}");
        }
        $j = json_decode((string) $resp, true);
        if ($status < 200 || $status >= 300 || !is_array($j)) {
            throw new \RuntimeException("InfinitePay respondeu {$status}: " . mb_substr((string) $resp, 0, 300));
        }
        return $j;
    }
}
