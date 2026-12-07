// Núcleo do "servidor central" simulado, em memória. Implementa as regras do doc 11:
// idempotência por id da operação, venda offline nunca recusada por estoque, conflito registrado,
// log de mudanças com cursor numérico para o pull.
import { comDigito } from '../public/lib/balanca.mjs';

const PRODUTOS_INICIAIS = [
  { id: 'p-banana', nome: 'Banana Prata', unidade: 'kg', preco_centavos: 799, codigo_balanca: '00001', codigos: [], saldo_mil: 30000 },
  { id: 'p-maca', nome: 'Maçã Gala', unidade: 'kg', preco_centavos: 899, codigo_balanca: '00002', codigos: [], saldo_mil: 20000 },
  { id: 'p-abacaxi', nome: 'Abacaxi', unidade: 'un', preco_centavos: 650, codigo_balanca: null, codigos: [comDigito('789100000003')], saldo_mil: 10000 },
  { id: 'p-suco', nome: 'Suco de Laranja 1L', unidade: 'un', preco_centavos: 1290, codigo_balanca: null, codigos: [comDigito('789100000001')], saldo_mil: 12000 },
];

export function criarNucleo({ agora = () => new Date(), limiteRelogioMs = 10 * 60 * 1000 } = {}) {
  const produtos = new Map();
  const saldos = new Map();          // produto_id -> quantidade em milésimos
  const operacoes = new Map();       // id da operação -> resultado (idempotência)
  const dispositivos = new Map();    // id -> última sequência recebida
  const movimentos = [];
  const vendas = new Map();
  const pedidos = new Map();
  const conflitos = [];
  const log = [];                    // { seq, tipo, dados }

  function registrarMudanca(tipo, dados) {
    log.push({ seq: log.length + 1, tipo, dados: structuredClone(dados) });
  }

  function movimentar(produtoId, deltaMil, tipo, origemId) {
    const novo = saldos.get(produtoId) + deltaMil;
    saldos.set(produtoId, novo);
    movimentos.push({ produto_id: produtoId, tipo, quantidade_delta_mil: deltaMil, origem_id: origemId, em: agora().toISOString() });
    registrarMudanca('SALDO', { produto_id: produtoId, quantidade_mil: novo });
    return novo;
  }

  for (const { saldo_mil, ...p } of PRODUTOS_INICIAIS) {
    produtos.set(p.id, p);
    saldos.set(p.id, saldo_mil);
    registrarMudanca('PRODUTO', p);
    registrarMudanca('SALDO', { produto_id: p.id, quantidade_mil: saldo_mil });
  }

  function validarVenda(payload) {
    if (!payload?.venda_id || !Array.isArray(payload.itens) || payload.itens.length === 0) return 'venda sem itens';
    for (const item of payload.itens) {
      const p = produtos.get(item.produto_id);
      if (!p) return `produto desconhecido: ${item.produto_id}`;
      if (!Number.isInteger(item.quantidade_mil) || item.quantidade_mil <= 0) return `quantidade inválida em ${p.nome}`;
      if (p.unidade === 'un' && item.quantidade_mil % 1000 !== 0) return `${p.nome} só aceita quantidade inteira`;
    }
    return null;
  }

  function aplicar(op, recebidoEm) {
    const anterior = operacoes.get(op.id);
    if (anterior) return { ...anterior, status: 'JA_APLICADA' };

    const conflitosOp = [];
    const ultima = dispositivos.get(op.dispositivo_id) ?? 0;
    if (op.sequencia > ultima + 1) {
      conflitosOp.push(novoConflito('LACUNA_SEQUENCIA', op.dispositivo_id, `esperava ${ultima + 1}, recebeu ${op.sequencia}`));
    }
    dispositivos.set(op.dispositivo_id, Math.max(ultima, op.sequencia));

    let resultado;
    if (op.tipo !== 'VENDA_CONCLUIDA') {
      resultado = { id: op.id, status: 'REJEITADA', motivo: `tipo não suportado no spike: ${op.tipo}` };
    } else {
      const motivo = validarVenda(op.payload);
      if (motivo) {
        resultado = { id: op.id, status: 'REJEITADA', motivo };
      } else {
        const venda = { ...op.payload, dispositivo_id: op.dispositivo_id, ocorrido_em: op.ocorrido_em, recebido_em: recebidoEm.toISOString() };
        vendas.set(venda.venda_id, venda);
        for (const item of op.payload.itens) {
          const saldo = movimentar(item.produto_id, -item.quantidade_mil, 'VENDA_FISICA', venda.venda_id);
          if (saldo < 0) {
            conflitosOp.push(novoConflito('ESTOQUE_NEGATIVO', item.produto_id,
              `${produtos.get(item.produto_id).nome} ficou em ${saldo / 1000} após a venda ${venda.venda_id}`));
          }
        }
        const desvio = Math.abs(recebidoEm - new Date(op.ocorrido_em));
        if (desvio > limiteRelogioMs && recebidoEm - new Date(op.ocorrido_em) < 0) {
          conflitosOp.push(novoConflito('RELOGIO_DIVERGENTE', op.dispositivo_id, `ocorrido_em no futuro em ${Math.round(desvio / 1000)} s`));
        }
        resultado = { id: op.id, status: 'APLICADA' };
      }
    }
    if (conflitosOp.length) resultado.conflitos = conflitosOp;
    operacoes.set(op.id, resultado);
    return resultado;
  }

  function novoConflito(tipo, referencia, descricao) {
    const c = { id: conflitos.length + 1, tipo, referencia, descricao, status: 'ABERTO', criado_em: agora().toISOString() };
    conflitos.push(c);
    return c;
  }

  return {
    push({ operacoes: ops }) {
      const recebidoEm = agora();
      const ordenadas = [...ops].sort((a, b) => a.sequencia - b.sequencia);
      return { resultados: ordenadas.map((op) => aplicar(op, recebidoEm)) };
    },

    pull(cursor = 0, limite = 500) {
      const mudancas = log.filter((m) => m.seq > cursor).slice(0, limite);
      const novoCursor = mudancas.length ? mudancas.at(-1).seq : cursor;
      return { mudancas, cursor: novoCursor, ha_mais: log.length > novoCursor };
    },

    // Simula o site: o servidor valida o saldo antes de aceitar (aqui, sem reserva/pagamento — isso é o spike 02).
    criarPedidoOnline({ produto_id, quantidade_mil }) {
      const p = produtos.get(produto_id);
      if (!p) throw new Error('produto desconhecido');
      if (saldos.get(produto_id) < quantidade_mil) throw new Error(`sem estoque para ${p.nome}`);
      const pedido = { id: `ped-${pedidos.size + 1}`, produto_id, quantidade_mil, status: 'PAGO', criado_em: agora().toISOString() };
      pedidos.set(pedido.id, pedido);
      movimentar(produto_id, -quantidade_mil, 'VENDA_ONLINE', pedido.id);
      registrarMudanca('PEDIDO', pedido);
      return pedido;
    },

    estado() {
      return {
        saldos: Object.fromEntries([...saldos].map(([id, q]) => [id, q / 1000])),
        vendas: vendas.size,
        operacoes_recebidas: operacoes.size,
        pedidos_online: pedidos.size,
        conflitos: structuredClone(conflitos),
        dispositivos: Object.fromEntries(dispositivos),
      };
    },
  };
}
