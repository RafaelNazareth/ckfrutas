import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { STATUS_PEDIDO } from '@frutas/dominio';
import { exigir, parametroId, validar } from '../http.ts';
import {
  buscarPedidoPainel,
  confirmarPagamentoManual,
  expirarReservasVencidas,
  listarPedidosPainel,
  mudarStatus,
  resumoPedidos,
} from '../pedidosOnline.ts';

/**
 * Painel de pedidos do site na retaguarda (doc 20 §3.4). Todas exigem `pedido.gerenciar` (ADMIN e OPERADOR;
 * PROVISÓRIO, doc 16 §16.8). Lógica em ../pedidosOnline.ts.
 */
export async function rotasPedidos(app: FastifyInstance): Promise<void> {
  const { banco, gateway } = app;

  /** Lista para o painel (mais recentes primeiro, até 200), com telefone, endereço, itens e histórico. */
  app.get('/api/pedidos', async (req) => {
    exigir(req, 'pedido.gerenciar');
    const filtro = validar(
      z.object({
        status: z.enum(STATUS_PEDIDO).optional(),
        desde: z.iso.datetime({ offset: true }).or(z.iso.date()).optional(),
      }),
      req.query,
    );
    await expirarReservasVencidas(banco);
    return { pedidos: await listarPedidosPainel(banco, filtro) };
  });

  /**
   * Selo do menu: contagem por status ("PAGO" = novos a separar) e total pago hoje.
   * O pedido pago não vira linha em `venda` (ver decisão em ../pedidosOnline.ts): "Vendas do dia" do caixa não o
   * inclui; o total do site sai aqui em totalPagoHojeCentavos.
   */
  app.get('/api/pedidos/resumo', async (req) => {
    exigir(req, 'pedido.gerenciar');
    await expirarReservasVencidas(banco);
    return resumoPedidos(banco);
  });

  app.get('/api/pedidos/:id', async (req) => {
    exigir(req, 'pedido.gerenciar');
    const { id } = validar(parametroId, req.params);
    await expirarReservasVencidas(banco);
    return buscarPedidoPainel(banco, id);
  });

  /** Muda o status (validarMudancaStatus do domínio). CANCELADO exige motivo e devolve reserva/estoque. */
  app.post('/api/pedidos/:id/status', async (req) => {
    const usuario = exigir(req, 'pedido.gerenciar');
    const { id } = validar(parametroId, req.params);
    const d = validar(
      z.object({ status: z.enum(STATUS_PEDIDO), motivo: z.string().trim().min(3).max(300).optional() }),
      req.body,
    );
    await mudarStatus(banco, id, d.status, d.motivo, usuario);
    return buscarPedidoPainel(banco, id);
  });

  /** Pix pela chave (doc 32 item B): a loja confirma que o dinheiro caiu. Só ADMIN (provisório). Idempotente. */
  app.post('/api/pedidos/:id/confirmar-pagamento', async (req) => {
    const usuario = exigir(req, 'pedido.confirmar_pagamento');
    const { id } = validar(parametroId, req.params);
    await confirmarPagamentoManual(banco, gateway, id, usuario);
    return buscarPedidoPainel(banco, id);
  });
}
