<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Dominio\LojaPedido as D;
use Frutas\Nucleo\App;
use Frutas\Nucleo\ErroHttp;
use Frutas\Nucleo\ErroIntegridade;
use Frutas\Nucleo\Limites;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\Resposta;
use Frutas\Nucleo\Util;
use Frutas\Pagamento\LojaGateway;
use Frutas\Servicos\ConfigLoja;
use Frutas\Servicos\Fotos;
use Frutas\Servicos\LojaPedidosOnline as Pedidos;
use Frutas\Servicos\Pagamento;

/**
 * Rotas PÚBLICAS da loja virtual (apps/api/src/rotas/loja.ts). Sem login DE PROPÓSITO (o site lê o catálogo sem
 * conta): só leitura e só campos que podem ir para a internet (nunca saldo, reservado, margem, atacado, custo).
 * Pedidos: POST cria e reserva; GET pelo código secreto (UUID) acompanha — nunca há listagem pública;
 * o webhook do gateway é só um aviso (o status é consultado no gateway).
 * CORS (qualquer origem) só nestas rotas: opção 'cors' do App + rota OPTIONS do preflight.
 */
final class Loja
{
    private const ROTA_CATALOGO = '/api/loja/catalogo';
    private const ROTA_PEDIDOS = '/api/loja/pedidos';
    private const ROTA_PEDIDO = '/api/loja/pedidos/:codigo';
    private const ROTA_SIMULAR = '/api/loja/pedidos/:codigo/simular-pagamento';
    private const ROTA_FOTO = '/api/loja/fotos/:fotoId';
    private const ROTA_CUPOM = '/api/loja/cupons/validar';

    /** Freio de cupom por IP (doc 32 item K): 20 tentativas em 10 min, dividido entre conferência e pedido. */
    private const CUPOM_MAXIMO = 20;
    private const CUPOM_JANELA_S = 600;

    /** Aviso (webhook) do gateway: rota pública sem assinatura → corpo pequeno e freio por IP (achado loja-02). */
    private const WEBHOOK_LIMITE_CORPO = 16_384;
    private const WEBHOOK_MAXIMO = 120;
    private const WEBHOOK_JANELA_S = 600;

    /** Rota OPTIONS do preflight (204) e as opções da rota pública com CORS. */
    private static function publica(App $app, string $url, string $metodos): array
    {
        $app->options($url, static fn () => Resposta::vazia(204), ['cors' => $metodos]);
        return ['cors' => $metodos];
    }

    private static function frearCupom(Req $req): void
    {
        $f = (new Limites($req->banco))->registrar('cupom', Util::chaveIp($req->ip), self::CUPOM_MAXIMO, self::CUPOM_JANELA_S);
        if (!$f['permitido']) {
            throw new ErroHttp(429, 'muitas tentativas de cupom; tente de novo em alguns minutos', null, ['retry-after' => (string) $f['esperarSegundos']]);
        }
    }

    /** Comparação em português sem diferenciar maiúscula/acento (Intl.Collator pt-BR, sensitivity 'base'). */
    private static function comparar(string $a, string $b): int
    {
        static $col = false;
        if ($col === false) {
            $col = class_exists(\Collator::class) ? new \Collator('pt_BR') : null;
            $col?->setStrength(\Collator::PRIMARY);
        }
        if ($col !== null) {
            return (int) $col->compare($a, $b);
        }
        $n = static function (string $s): string {
            $t = class_exists(\Normalizer::class) ? (\Normalizer::normalize($s, \Normalizer::FORM_D) ?: $s) : $s;
            $t = preg_replace('/[\x{0300}-\x{036f}]/u', '', $t) ?? $t;
            return mb_strtolower((string) (@iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $t) ?: $t), 'UTF-8');
        };
        return strcmp($n($a), $n($b));
    }

    /** Number(x) do JS, para o subtotal da conferência de cupom (NaN = null). */
    private static function numeroJs(mixed $v): int|float|null
    {
        return match (true) {
            $v === null => 0,
            is_bool($v) => $v ? 1 : 0,
            is_int($v), is_float($v) => $v,
            is_string($v) => trim($v) === '' ? 0 : (is_numeric(trim($v)) ? trim($v) + 0 : null),
            default => null,
        };
    }

    public static function registrar(App $app): void
    {
        $app->get(self::ROTA_CATALOGO, static function (Req $req) {
            // Pública de propósito: não chama exigir(). Reservas vencidas voltam a ficar disponíveis antes.
            Pedidos::expirarReservasVencidas($req->banco);
            $linhas = $req->banco->query(
                'SELECT p.id, p.codigo_curto, p.nome, c.nome AS categoria, p.unidade, p.preco_centavos, p.icone,
                        ' . Fotos::sql('p') . ' AS foto_url_tela, p.descricao_site, p.esgotado_manual, p.margem_seguranca_milesimos,
                        COALESCE(s.quantidade_milesimos, 0) AS saldo, COALESCE(s.reservado_milesimos, 0) AS reservado
                   FROM produto p
                   LEFT JOIN categoria c ON c.id = p.categoria_id
                   LEFT JOIN saldo_estoque s ON s.produto_id = p.id
                  WHERE p.ativo = 1 AND p.vendido_online = 1',
            );
            $produtos = [];
            foreach ($linhas as $l) {
                if (!D::ehUnidade($l['unidade'])) {
                    throw new ErroIntegridade("produto {$l['id']} com unidade desconhecida: {$l['unidade']}");
                }
                $s = D::situacaoNoSite((int) $l['saldo'], (int) $l['reservado'], (int) $l['margem_seguranca_milesimos'], (bool) $l['esgotado_manual'], true);
                // Lista branca: nada da linha do banco vaza por acidente.
                $produtos[] = [
                    'id' => $l['id'],
                    'codigoCurto' => (int) $l['codigo_curto'],
                    'nome' => $l['nome'],
                    'categoria' => $l['categoria'],
                    'unidade' => $l['unidade'],
                    'fracionavel' => D::fracionavel($l['unidade']),
                    'precoCentavos' => (int) $l['preco_centavos'],
                    'icone' => $l['icone'],
                    'fotoUrl' => Fotos::urlDaLinha($l['foto_url_tela']),
                    'descricao' => $l['descricao_site'],
                    'situacao' => $s['rotulo'],
                ];
            }
            usort($produtos, static function ($a, $b) {
                if ($a['categoria'] !== $b['categoria']) {
                    if ($a['categoria'] === null) {
                        return 1;
                    }
                    if ($b['categoria'] === null) {
                        return -1;
                    }
                    $c = self::comparar($a['categoria'], $b['categoria']);
                    if ($c !== 0) {
                        return $c;
                    }
                }
                return self::comparar($a['nome'], $b['nome']);
            });
            $categorias = [];
            foreach ($produtos as $p) {
                if ($p['categoria'] !== null && !in_array($p['categoria'], $categorias, true)) {
                    $categorias[] = $p['categoria'];
                }
            }
            usort($categorias, [self::class, 'comparar']);
            $loja = ConfigLoja::publica(ConfigLoja::ler($req->banco), Pagamento::formasAceitas($req->config), Pagamento::prazoReservaMinutos($req->config));
            return Resposta::json(
                ['geradoEm' => Util::agoraIso(), 'loja' => $loja, 'categorias' => $categorias, 'produtos' => $produtos],
                200,
                ['cache-control' => 'public, max-age=60'],
            );
        }, self::publica($app, self::ROTA_CATALOGO, 'GET, HEAD, OPTIONS'));

        // Foto do produto: o id muda a cada troca de foto, então o cache é "para sempre" e o ETag é o próprio id.
        $app->get(self::ROTA_FOTO, static function (Req $req) {
            $fotoId = $req->params['fotoId'] ?? '';
            if (!D::ehUuid($fotoId)) {
                throw new ErroHttp(404, 'foto não encontrada');
            }
            $etag = '"' . strtolower($fotoId) . '"';
            $cache = 'public, max-age=31536000, immutable';
            if (($req->cabecalho('if-none-match') ?? null) === $etag) {
                return Resposta::vazia(304, ['etag' => $etag, 'cache-control' => $cache]);
            }
            $l = $req->banco->uma('SELECT tipo, dados FROM foto_produto WHERE id = ?', [strtolower($fotoId)]);
            if ($l === null) {
                throw new ErroHttp(404, 'foto não encontrada');
            }
            return Resposta::bruta((string) $l['dados'], (string) $l['tipo'], 200, [
                'cache-control' => $cache,
                'etag' => $etag,
                'x-content-type-options' => 'nosniff',
            ]);
        }, self::publica($app, self::ROTA_FOTO, 'GET, HEAD, OPTIONS'));

        // Novo pedido do site: 201 criado; 200 se a mesma `idempotencia` já existia; 409 { erro, indisponiveis }.
        $app->post(self::ROTA_PEDIDOS, static function (Req $req) {
            $cupom = is_array($req->corpo) ? ($req->corpo['cupom'] ?? null) : null;
            if (is_string($cupom) && trim($cupom) !== '') {
                self::frearCupom($req);
            }
            $gateway = LojaGateway::doConfig($req->config, $req->banco);
            // Freios por endereço/telefone (por hora e pedidos aguardando pagamento) ficam DENTRO da transação do
            // pedido, conferidos e anotados juntos (achados loja-01 e loja-01-residual): ver LojaPedidosOnline::PEDIDOS_*.
            $r = Pedidos::criarPedido($req->banco, $gateway, $req->config, $req->corpo, $req->ip);
            $h = ['cache-control' => 'no-store'];
            if ($r['tipo'] === 'INDISPONIVEL') {
                return Resposta::json(['erro' => 'alguns produtos acabaram ou não têm a quantidade pedida', 'indisponiveis' => $r['indisponiveis']], 409, $h);
            }
            return Resposta::json(['pedido' => $r['pedido'], 'cobranca' => $r['cobranca']], $r['tipo'] === 'CRIADO' ? 201 : 200, $h);
        }, self::publica($app, self::ROTA_PEDIDOS, 'POST, OPTIONS'));

        // Acompanhar o pedido pelo código secreto (telefone não volta).
        $app->get(self::ROTA_PEDIDO, static function (Req $req) {
            $codigo = $req->params['codigo'] ?? '';
            if (!D::ehUuid($codigo)) {
                throw new ErroHttp(404, 'pedido não encontrado');
            }
            Pedidos::expirarReservasVencidas($req->banco);
            $r = Pedidos::pedidoPublicoComCobranca($req->banco, LojaGateway::doConfig($req->config, $req->banco), $req->config, strtolower($codigo));
            if ($r === null) {
                throw new ErroHttp(404, 'pedido não encontrado');
            }
            return Resposta::json($r, 200, ['cache-control' => 'no-store']);
        }, self::publica($app, self::ROTA_PEDIDO, 'GET, HEAD, OPTIONS'));

        // Só com o gateway SIMULADO (senão 404): "paga" no simulador e segue o MESMO fluxo do webhook.
        $app->post(self::ROTA_SIMULAR, static function (Req $req) {
            $gateway = LojaGateway::doConfig($req->config, $req->banco);
            if (!$gateway->simulado()) {
                throw new ErroHttp(404, 'rota disponível só com o pagamento simulado');
            }
            $codigo = $req->params['codigo'] ?? '';
            if (!D::ehUuid($codigo)) {
                throw new ErroHttp(404, 'pedido não encontrado');
            }
            $codigo = strtolower($codigo);
            Pedidos::expirarReservasVencidas($req->banco);
            $cobrancaId = Pedidos::cobrancaIdDoPedido($req->banco, $codigo);
            if ($cobrancaId === false) {
                throw new ErroHttp(404, 'pedido não encontrado');
            }
            if ($cobrancaId === null) {
                throw new ErroHttp(409, 'o pedido ainda não tem cobrança');
            }
            // O aviso da simulação grava resultado PAGO: é o "pago no gateway" do simulador (ver LojaGateway).
            Pedidos::processarAvisoGateway($req->banco, $gateway, $req->config, $cobrancaId, ['simulacao' => true, 'cobrancaId' => $cobrancaId], 'PAGO');
            $r = Pedidos::pedidoPublicoComCobranca($req->banco, $gateway, $req->config, $codigo);
            if ($r === null) {
                throw new ErroHttp(404, 'pedido não encontrado');
            }
            return Resposta::json($r, 200, ['cache-control' => 'no-store']);
        }, self::publica($app, self::ROTA_SIMULAR, 'POST, OPTIONS'));

        // Conferir um cupom antes de fechar o pedido. O pedido confere de novo (com trava) ao ser criado.
        $app->post(self::ROTA_CUPOM, static function (Req $req) {
            self::frearCupom($req);
            $corpo = is_array($req->corpo) ? $req->corpo : [];
            $codigo = $corpo['codigo'] ?? null;
            if (!is_string($codigo) || D::tamanhoJs($codigo) > 30) {
                throw new ErroHttp(400, 'informe o cupom');
            }
            $sub = self::numeroJs($corpo['subtotalCentavos'] ?? null);
            $subInt = $sub === null ? null : D::inteiroJs($sub);
            if ($subInt === null || $subInt < 0 || $subInt > 100_000_000) {
                throw new ErroHttp(400, 'subtotal inválido');
            }
            $c = Pedidos::descontoDoCupom($req->banco, $codigo, $subInt, false);
            return Resposta::json(
                ['codigo' => $c['codigo'], 'descricao' => $c['descricao'], 'descontoCentavos' => $c['descontoCentavos']],
                200,
                ['cache-control' => 'no-store'],
            );
        }, self::publica($app, self::ROTA_CUPOM, 'POST, OPTIONS'));

        // Aviso (webhook) do gateway: servidor→servidor, sem CORS. Do corpo só sai o id da cobrança.
        $app->post('/api/loja/webhook/:gateway', static function (Req $req) {
            $gateway = LojaGateway::doConfig($req->config, $req->banco);
            if (($req->params['gateway'] ?? '') !== $gateway->nome) {
                throw new ErroHttp(404, 'gateway desconhecido');
            }
            $f = (new Limites($req->banco))->registrar('webhook-ip', Util::chaveIp($req->ip), self::WEBHOOK_MAXIMO, self::WEBHOOK_JANELA_S);
            if (!$f['permitido']) {
                throw new ErroHttp(429, 'muitos avisos; tente de novo em alguns minutos', null, ['retry-after' => (string) $f['esperarSegundos']]);
            }
            $corpo = $req->corpo;
            if ($corpo === null && $req->corpoCru !== '') {
                // A InfinitePay não documenta o formato do aviso: aceita também formulário.
                parse_str($req->corpoCru, $form);
                $corpo = $form;
            }
            $resultado = Pedidos::processarAvisoGateway($req->banco, $gateway, $req->config, $gateway->idDaCobrancaNoAviso($corpo), $corpo);
            return ['recebido' => true, 'resultado' => $resultado];
        }, ['corpoBruto' => true, 'limiteCorpo' => self::WEBHOOK_LIMITE_CORPO]);

        // Volta do cliente depois de pagar na InfinitePay (?order_nsu&transaction_nsu&slug&capture_method&receipt_url).
        // A URL qualquer um monta: só serve para CONSULTAR a InfinitePay (mesma regra do aviso) e levar ao pedido.
        $app->get('/api/loja/retorno/infinitepay', static function (Req $req) {
            $gateway = LojaGateway::doConfig($req->config, $req->banco);
            if ($gateway->nome !== 'infinitepay') {
                throw new ErroHttp(404, 'gateway desconhecido');
            }
            $q = $req->query;
            $codigo = $gateway->idDaCobrancaNoAviso($q);
            if ($codigo !== null) {
                $limite = (new Limites($req->banco))->registrar('retorno-pagamento', Util::chaveIp($req->ip), 30, 600);
                if ($limite['permitido']) {
                    try {
                        Pedidos::processarAvisoGateway($req->banco, $gateway, $req->config, $codigo, [
                            'origem' => 'retorno do cliente',
                            'order_nsu' => $codigo,
                            'transaction_nsu' => (string) ($q['transaction_nsu'] ?? ''),
                            'slug' => (string) ($q['slug'] ?? ''),
                            'capture_method' => (string) ($q['capture_method'] ?? ''),
                        ]);
                    } catch (\Throwable) {
                        // Falhou a consulta: o aviso (webhook) ainda confirma; o cliente vê o pedido aguardando.
                    }
                }
            }
            $base = \Frutas\Pagamento\InfinitePay::doConfig($req->config)->urlLoja();
            $destino = $base . '/' . ($codigo !== null ? '#/pedido/' . $codigo : '');
            return Resposta::bruta('', 'text/plain; charset=utf-8', 302, ['location' => $destino, 'cache-control' => 'no-store']);
        });
    }
}
