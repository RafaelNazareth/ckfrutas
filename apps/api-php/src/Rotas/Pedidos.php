<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Dominio\LojaPedido as D;
use Frutas\Nucleo\App;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\Util;
use Frutas\Nucleo\V;
use Frutas\Pagamento\LojaGateway;
use Frutas\Servicos\LojaPedidosOnline as Servico;

/**
 * Painel de pedidos do site na retaguarda (apps/api/src/rotas/pedidos.ts). Todas exigem `pedido.gerenciar`
 * (ADMIN e OPERADOR; PROVISÓRIO, doc 16 §16.8); confirmar o Pix pela chave exige `pedido.confirmar_pagamento`.
 */
final class Pedidos
{
    public static function registrar(App $app): void
    {
        $app->get('/api/pedidos', static function (Req $req) {
            $req->exigir('pedido.gerenciar');
            $f = V::validar(V::object([
                'status' => V::enum(D::STATUS)->optional(),
                'desde' => V::union([V::string()->datetime(), V::string()->date()])->optional(),
            ]), $req->query);
            $filtro = [];
            if (isset($f['status'])) {
                $filtro['status'] = $f['status'];
            }
            if (isset($f['desde'])) {
                $d = $f['desde'];
                $filtro['desde'] = Util::instante(strlen($d) === 10 ? $d . 'T00:00:00Z' : $d);
            }
            Servico::expirarReservasVencidas($req->banco);
            return ['pedidos' => Servico::listarPedidosPainel($req->banco, $filtro)];
        });

        // Selo do menu: contagem por status ("PAGO" = novos a separar) e total pago hoje.
        $app->get('/api/pedidos/resumo', static function (Req $req) {
            $req->exigir('pedido.gerenciar');
            Servico::expirarReservasVencidas($req->banco);
            return Servico::resumoPedidos($req->banco);
        });

        $app->get('/api/pedidos/:id', static function (Req $req) {
            $req->exigir('pedido.gerenciar');
            $id = strtolower($req->id());
            Servico::expirarReservasVencidas($req->banco);
            return Servico::buscarPedidoPainel($req->banco, $id);
        });

        // Muda o status (validarMudancaStatus do domínio). CANCELADO exige motivo e devolve reserva/estoque.
        $app->post('/api/pedidos/:id/status', static function (Req $req) {
            $usuario = $req->exigir('pedido.gerenciar');
            $id = strtolower($req->id());
            $d = V::validar(V::object([
                'status' => V::enum(D::STATUS),
                'motivo' => V::string()->limpo()->trim()->min(3)->max(300)->optional(),
            ]), $req->corpo);
            Servico::mudarStatus($req->banco, $id, $d['status'], $d['motivo'] ?? null, $usuario);
            return Servico::buscarPedidoPainel($req->banco, $id);
        });

        // Pix pela chave (doc 32 item B): a loja confirma que o dinheiro caiu. Só ADMIN (provisório). Idempotente.
        $app->post('/api/pedidos/:id/confirmar-pagamento', static function (Req $req) {
            $usuario = $req->exigir('pedido.confirmar_pagamento');
            $id = strtolower($req->id());
            Servico::confirmarPagamentoManual($req->banco, LojaGateway::doConfig($req->config, $req->banco), $id, $usuario);
            return Servico::buscarPedidoPainel($req->banco, $id);
        });
    }
}
