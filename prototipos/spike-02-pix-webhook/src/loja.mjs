// Núcleo da loja virtual: pedido → reserva com expiração → cobrança Pix → confirmação pelo gateway.
// Regras testadas (sugestões, não aprovadas — RN-RES-02, RN-PAG-02/03, RN-PED-07):
//  * o servidor nunca confia no navegador: estoque e status do pagamento são verificados aqui;
//  * webhook é só um "aviso": o status real é sempre consultado no gateway;
//  * tudo idempotente: o mesmo aviso repetido não baixa estoque duas vezes;
//  * pagamento aprovado depois da reserva expirar é tratado (re-reserva ou conflito para estorno).

export const PEDIDO = Object.freeze({
  AGUARDANDO_PAGAMENTO: 'AGUARDANDO_PAGAMENTO',
  PAGO: 'PAGO',
  EXPIRADO: 'EXPIRADO',
  CANCELADO: 'CANCELADO',
  PAGO_SEM_ESTOQUE: 'PAGO_SEM_ESTOQUE',
});

export function criarLoja({ gateway, agora = () => new Date(), expiracaoPixMin = 30, folgaReservaMin = 5, produtos: iniciais }) {
  const produtos = new Map(iniciais.map((p) => [p.id, { ...p }]));
  const saldo = new Map(iniciais.map((p) => [p.id, p.saldo_mil]));
  const reservado = new Map(iniciais.map((p) => [p.id, 0]));
  const pedidos = new Map();
  const porGateway = new Map();   // gatewayId -> pedidoId
  const avisos = new Set();       // ids de avisos já processados
  const conflitos = [];
  const movimentos = [];
  let numero = 1000;

  const disponivel = (id) => saldo.get(id) - reservado.get(id);

  function tentarReservar(itens) {
    for (const i of itens) if (disponivel(i.produto_id) < i.quantidade_mil) return false;
    for (const i of itens) reservado.set(i.produto_id, reservado.get(i.produto_id) + i.quantidade_mil);
    return true;
  }

  function liberar(pedido) {
    if (pedido.reserva !== 'ATIVA') return;
    for (const i of pedido.itens) reservado.set(i.produto_id, reservado.get(i.produto_id) - i.quantidade_mil);
    pedido.reserva = 'LIBERADA';
  }

  function baixar(pedido) {
    for (const i of pedido.itens) {
      reservado.set(i.produto_id, reservado.get(i.produto_id) - i.quantidade_mil);
      saldo.set(i.produto_id, saldo.get(i.produto_id) - i.quantidade_mil);
      movimentos.push({ tipo: 'VENDA_ONLINE', produto_id: i.produto_id, quantidade_delta_mil: -i.quantidade_mil, pedido_id: pedido.id });
    }
    pedido.reserva = 'CONVERTIDA';
  }

  async function criarPedido({ itens, cliente }) {
    if (!Array.isArray(itens) || itens.length === 0) throw new ErroPedido('carrinho vazio');
    const linhas = itens.map(({ produto_id, quantidade_mil }) => {
      const p = produtos.get(produto_id);
      if (!p || !p.ativo) throw new ErroPedido(`produto indisponível: ${produto_id}`);
      if (!Number.isInteger(quantidade_mil) || quantidade_mil <= 0) throw new ErroPedido('quantidade inválida');
      // Preço vem do servidor, nunca do navegador.
      return { produto_id, nome: p.nome, quantidade_mil, preco_unitario_centavos: p.preco_centavos,
        subtotal_centavos: Math.round((quantidade_mil * p.preco_centavos) / 1000) };
    });
    if (!tentarReservar(linhas)) throw new ErroPedido('sem estoque suficiente', 409);

    const id = `ped-${++numero}`;
    const total = linhas.reduce((s, l) => s + l.subtotal_centavos, 0);
    const reservaAte = new Date(agora().getTime() + (expiracaoPixMin + folgaReservaMin) * 60000);
    const pedido = { id, itens: linhas, total_centavos: total, status: PEDIDO.AGUARDANDO_PAGAMENTO, reserva: 'ATIVA',
      reserva_expira_em: reservaAte.toISOString(), criado_em: agora().toISOString(), cliente };
    pedidos.set(id, pedido);

    try {
      const cobranca = await gateway.criarCobrancaPix({ pedidoId: id, valorCentavos: total, expiraEmMin: expiracaoPixMin, pagador: cliente });
      pedido.pagamento = { gateway_id: cobranca.gatewayId, qr_code: cobranca.qrCode, ticket_url: cobranca.ticketUrl, expira_em: cobranca.expiraEm };
      porGateway.set(cobranca.gatewayId, id);
    } catch (e) {
      liberar(pedido);
      pedido.status = PEDIDO.CANCELADO;
      throw new ErroPedido(`falha ao gerar cobrança: ${e.message}`, 502);
    }
    return structuredClone(pedido);
  }

  function aplicarStatus(pedido, statusGateway) {
    if (statusGateway === 'APROVADO') {
      if (pedido.status === PEDIDO.PAGO || pedido.status === PEDIDO.PAGO_SEM_ESTOQUE) return 'JA_PROCESSADO';
      if (pedido.reserva !== 'ATIVA' && !tentarReservar(pedido.itens)) {
        // Pagamento chegou depois da reserva expirar e o estoque acabou: precisa de ação humana.
        pedido.status = PEDIDO.PAGO_SEM_ESTOQUE;
        pedido.pago_em = agora().toISOString();
        conflitos.push({ tipo: 'PAGO_SEM_ESTOQUE', pedido_id: pedido.id, descricao: 'estornar ou contatar o cliente (RN-PED-07)' });
        return 'CONFLITO';
      }
      pedido.reserva = 'ATIVA';
      baixar(pedido);
      pedido.status = PEDIDO.PAGO;
      pedido.pago_em = agora().toISOString();
      return 'PAGO';
    }
    if (['EXPIRADO', 'CANCELADO', 'RECUSADO'].includes(statusGateway) && pedido.status === PEDIDO.AGUARDANDO_PAGAMENTO) {
      liberar(pedido);
      pedido.status = statusGateway === 'EXPIRADO' ? PEDIDO.EXPIRADO : PEDIDO.CANCELADO;
      return pedido.status;
    }
    return 'SEM_MUDANCA';
  }

  // Chamado pelo webhook (já com a assinatura validada).
  async function processarAviso({ avisoId, gatewayId }) {
    if (avisoId && avisos.has(avisoId)) return 'AVISO_DUPLICADO';
    const pedidoId = porGateway.get(String(gatewayId));
    if (!pedidoId) return 'DESCONHECIDO';
    const { status } = await gateway.consultar(String(gatewayId));
    const resultado = aplicarStatus(pedidos.get(pedidoId), status);
    // Só memoriza avisos que mudaram algo: um reenvio do mesmo aviso depois da aprovação ainda precisa valer.
    if (avisoId && resultado !== 'SEM_MUDANCA') avisos.add(avisoId);
    return resultado;
  }

  // Rotina periódica: libera reservas vencidas. O pedido continua podendo ser pago depois (ver aplicarStatus).
  function expirarReservas() {
    const liberados = [];
    for (const p of pedidos.values()) {
      if (p.status === PEDIDO.AGUARDANDO_PAGAMENTO && p.reserva === 'ATIVA' && new Date(p.reserva_expira_em) <= agora()) {
        liberar(p);
        p.status = PEDIDO.EXPIRADO;
        liberados.push(p.id);
      }
    }
    return liberados;
  }

  // Rede de segurança para webhooks perdidos: consulta o gateway para pedidos ainda abertos.
  async function reconciliar() {
    const resultados = {};
    for (const p of pedidos.values()) {
      if (p.status !== PEDIDO.AGUARDANDO_PAGAMENTO && p.status !== PEDIDO.EXPIRADO) continue;
      if (!p.pagamento) continue;
      const { status } = await gateway.consultar(p.pagamento.gateway_id);
      resultados[p.id] = aplicarStatus(p, status);
    }
    return resultados;
  }

  return {
    criarPedido,
    processarAviso,
    expirarReservas,
    reconciliar,
    pedido: (id) => structuredClone(pedidos.get(id)),
    catalogo: () => [...produtos.values()].map((p) => ({ ...p, disponivel_mil: disponivel(p.id), saldo_mil: undefined })),
    estoque: () => Object.fromEntries([...produtos.keys()].map((id) => [id, { saldo: saldo.get(id) / 1000, reservado: reservado.get(id) / 1000, disponivel: disponivel(id) / 1000 }])),
    conflitos: () => structuredClone(conflitos),
    movimentos: () => structuredClone(movimentos),
  };
}

export class ErroPedido extends Error {
  constructor(mensagem, status = 400) {
    super(mensagem);
    this.status = status;
  }
}

export const PRODUTOS_EXEMPLO = [
  { id: 'p-morango', nome: 'Morango (bandeja)', unidade: 'un', preco_centavos: 1290, saldo_mil: 10000, ativo: true },
  { id: 'p-banana', nome: 'Banana Prata', unidade: 'kg', preco_centavos: 799, saldo_mil: 30000, ativo: true },
];
