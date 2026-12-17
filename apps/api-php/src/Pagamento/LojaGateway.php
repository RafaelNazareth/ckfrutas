<?php
declare(strict_types=1);

namespace Frutas\Pagamento;

use Frutas\Dominio\Pix;
use Frutas\Nucleo\Banco;
use Frutas\Nucleo\ErroValorInvalido;
use Frutas\Servicos\ConfigLoja;
use Frutas\Servicos\Pagamento;

/**
 * Gateway de pagamento (grupo Loja) — apps/api/src/pagamento/{gateway,simulado,pixManual}.ts.
 * O nome vem de config['pagamentoGateway'] (Servicos\Pagamento). Regras de segurança iguais às do Node:
 * dados de cartão nunca passam pelo servidor; o webhook é só aviso (o status vem de consultarCobranca).
 *
 * SIMULADO no PHP: não há memória entre requisições, então "pago no gateway" fica no banco: é a existência de um
 * evento_gateway do simulado com resultado 'PAGO' para a cobrança. Só a rota simular-pagamento grava esse resultado
 * sem consultar (é ela que "paga" no simulador); um webhook comum grava o que a consulta respondeu, então um corpo
 * mentiroso nunca vira PAGO.
 */
final class LojaGateway
{
    private function __construct(public readonly string $nome, private readonly Banco $banco, private readonly array $config = [])
    {
    }

    public static function doConfig(array $config, Banco $banco): self
    {
        return new self(Pagamento::nome($config), $banco, $config);
    }

    public function simulado(): bool
    {
        return $this->nome === 'simulado';
    }

    public function confirmacaoManual(): bool
    {
        return $this->nome === 'pix-manual';
    }

    /**
     * @param array{codigo:string,numero:int,totalCentavos:int,pagamento:string,expiraEm:string,descricao:string} $p
     * @return array{id:string, publica:array}
     */
    public function criarCobranca(array $p): array
    {
        if ($this->nome === 'infinitepay') {
            // O id da cobrança é o código do pedido (order_nsu na InfinitePay).
            $url = InfinitePay::doConfig($this->config)->criarLink($p['codigo'], $p['numero'], $p['totalCentavos'], $p['nomeCliente'] ?? '');
            return [
                'id' => $p['codigo'],
                'publica' => ['gateway' => $this->nome, 'tipo' => 'LINK', 'urlPagamento' => $url, 'forma' => $p['pagamento'], 'simulada' => false],
            ];
        }
        if ($this->nome === 'pix-manual') {
            if ($p['pagamento'] !== 'PIX') {
                throw new ErroValorInvalido('o cartão ainda não está disponível no site');
            }
            $c = ConfigLoja::ler($this->banco);
            if (!$c['pixChave']) {
                throw new ErroValorInvalido('a loja ainda não cadastrou a chave Pix');
            }
            $copia = Pix::gerarBrCode(
                $c['pixChave'],
                $c['pixNomeRecebedor'] ?: $c['nome'],
                $c['cidade'] ?: 'SAO PAULO',
                $p['totalCentavos'],
                Pix::txidDoPedido($p['numero']),
            );
            return [
                'id' => 'pixm-' . $p['codigo'],
                'publica' => [
                    'gateway' => $this->nome,
                    'tipo' => 'PIX',
                    'copiaECola' => $copia,
                    'expiraEm' => $p['expiraEm'],
                    'simulada' => false,
                    'confirmacaoManual' => true,
                ],
            ];
        }
        // simulado
        $id = 'sim-' . self::uuidv4();
        if ($p['pagamento'] === 'PIX') {
            $valor = number_format($p['totalCentavos'] / 100, 2, ',', '');
            return [
                'id' => $id,
                'publica' => [
                    'gateway' => $this->nome,
                    'tipo' => 'PIX',
                    'copiaECola' => "CK FRUTAS - PIX DE DEMONSTRACAO - NAO PAGAR - PEDIDO {$p['numero']} - R$ {$valor} - {$id}",
                    'expiraEm' => $p['expiraEm'],
                    'simulada' => true,
                ],
            ];
        }
        return ['id' => $id, 'publica' => ['gateway' => $this->nome, 'tipo' => 'CARTAO', 'urlPagamento' => null, 'simulada' => true]];
    }

    /** 'PENDENTE' | 'PAGO' | 'RECUSADO' | 'EXPIRADO' — fonte da verdade do pagamento (nunca o corpo do webhook). */
    public function consultarCobranca(string $cobrancaId, mixed $aviso = null): string
    {
        if ($this->nome === 'infinitepay') {
            // A consulta da InfinitePay exige transaction_nsu e slug, que chegam no aviso ou no retorno do cliente.
            $a = is_array($aviso) ? $aviso : [];
            $transacao = is_scalar($a['transaction_nsu'] ?? null) ? (string) $a['transaction_nsu'] : '';
            $slug = $a['invoice_slug'] ?? ($a['slug'] ?? '');
            $slug = is_scalar($slug) ? (string) $slug : '';
            $p = $this->banco->uma("SELECT total_centavos FROM pedido_online WHERE gateway = 'infinitepay' AND cobranca_id = ?", [$cobrancaId]);
            if ($p === null) {
                return 'PENDENTE';
            }
            return InfinitePay::doConfig($this->config)->conferir($cobrancaId, $transacao, $slug, (int) $p['total_centavos']);
        }
        if ($this->nome !== 'simulado') {
            return 'PENDENTE'; // pix-manual: a loja confirma no painel
        }
        $l = $this->banco->uma(
            "SELECT 1 AS pago FROM evento_gateway WHERE gateway = 'simulado' AND cobranca_id = ? AND resultado = 'PAGO' LIMIT 1",
            [$cobrancaId],
        );
        return $l !== null ? 'PAGO' : 'PENDENTE';
    }

    /** Do corpo do aviso, só o id da cobrança (null = irreconhecível). */
    public function idDaCobrancaNoAviso(mixed $corpo): ?string
    {
        if ($this->nome === 'infinitepay') {
            $id = is_array($corpo) ? ($corpo['order_nsu'] ?? null) : null;
            return is_string($id) && preg_match('/^[0-9a-f-]{36}$/', strtolower($id)) ? strtolower($id) : null;
        }
        if ($this->nome !== 'simulado') {
            return null;
        }
        $id = is_array($corpo) ? ($corpo['cobrancaId'] ?? null) : null;
        if (!is_string($id) || $id === '') {
            return null;
        }
        $n = intdiv(strlen((string) @mb_convert_encoding($id, 'UTF-16LE', 'UTF-8')), 2);
        return $n > 0 && $n <= 200 ? $id : null;
    }

    private static function uuidv4(): string
    {
        $b = random_bytes(16);
        $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
        $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
        $h = bin2hex($b);
        return substr($h, 0, 8) . '-' . substr($h, 8, 4) . '-' . substr($h, 12, 4) . '-' . substr($h, 16, 4) . '-' . substr($h, 20);
    }
}
