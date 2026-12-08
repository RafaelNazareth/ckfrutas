import { describe, expect, it } from 'vitest';
import { contarAba, linkWhatsAppCliente, mensagemDoStatus, pedidosDaAba, seloDoStatus, type PedidoPainel } from './logica.ts';

function p(numero: number, status: PedidoPainel['status'], criadoEm: string): PedidoPainel {
  return {
    id: String(numero), codigo: String(numero), numero, criadoEm, status,
    cliente: { nome: 'Ana', telefone: '11988887777' },
    entrega: { tipo: 'RETIRADA', endereco: null, taxaCentavos: 0 }, pagamento: 'PIX', itens: [],
    subtotalCentavos: 0, descontoCentavos: 0, cupom: null, totalCentavos: 0, temItemPorPeso: false, reservaAte: null,
    rotuloStatus: '', observacao: null, pagoEm: null, atualizadoEm: criadoEm, estornoPendente: false,
    cancelamento: null, proximosStatus: [], eventos: [],
  };
}

const lista = [
  p(1, 'PAGO', '2026-11-10T10:00:00Z'),
  p(2, 'SEPARANDO', '2026-11-10T09:00:00Z'),
  p(3, 'AGUARDANDO_PAGAMENTO', '2026-11-10T11:00:00Z'),
  p(4, 'ENTREGUE', '2026-11-09T10:00:00Z'),
  p(5, 'EXPIRADO', '2026-11-10T08:00:00Z'),
];

describe('abas do painel', () => {
  it('a fazer: pagos e em andamento, o mais antigo primeiro', () => {
    expect(pedidosDaAba(lista, 'FAZER').map((x) => x.numero)).toEqual([2, 1]);
  });
  it('aguardando pagamento e concluídos', () => {
    expect(pedidosDaAba(lista, 'PAGAMENTO').map((x) => x.numero)).toEqual([3]);
    expect(pedidosDaAba(lista, 'CONCLUIDOS').map((x) => x.numero)).toEqual([5, 4]);
    expect(contarAba(lista, 'FAZER')).toBe(2);
  });
});

describe('detalhes', () => {
  it('pago (novo) chama atenção; cancelado/expirado em vermelho', () => {
    expect(seloDoStatus('PAGO')).toBe('alerta');
    expect(seloDoStatus('EXPIRADO')).toBe('perigo');
    expect(seloDoStatus('SEPARANDO')).toBe('neutro');
  });
  it('link do WhatsApp com DDI 55', () => {
    expect(linkWhatsAppCliente('(11) 98888-7777', 12)).toMatch(/^https:\/\/wa\.me\/5511988887777\?text=/);
    expect(linkWhatsAppCliente('123', 12)).toBeNull();
  });
});

describe('mensagemDoStatus (aviso pronto para mandar no WhatsApp)', () => {
  const base = p(40, 'PAGO', '2026-11-10T10:00:00Z');
  it('pago, separando, pronto para retirar, a caminho e entregue', () => {
    expect(mensagemDoStatus({ ...base, cliente: { nome: 'Ana Souza', telefone: '1' } })).toBe(
      'Olá, Ana! Aqui é da CK Frutas. Recebemos o pagamento do seu pedido nº 40 e já vamos separar.',
    );
    expect(mensagemDoStatus({ ...base, status: 'SEPARANDO' })).toContain('estamos separando');
    expect(mensagemDoStatus({ ...base, status: 'PRONTO_RETIRADA' })).toContain('está pronto para retirar');
    expect(mensagemDoStatus({ ...base, status: 'PRONTO_RETIRADA' })).toContain('nº 40');
    expect(mensagemDoStatus({ ...base, status: 'A_CAMINHO' })).toContain('saiu para entrega');
    expect(mensagemDoStatus({ ...base, status: 'ENTREGUE' })).toContain('Obrigado');
  });
  it('item por quilo: avisa que a diferença do peso é acertada', () => {
    expect(mensagemDoStatus({ ...base, status: 'PRONTO_RETIRADA', temItemPorPeso: true })).toContain('diferença');
  });
  it('cancelado: motivo e, se já pago, devolução do valor', () => {
    const c = { ...base, status: 'CANCELADO' as const, cancelamento: { motivo: 'acabou o morango' }, estornoPendente: true };
    expect(mensagemDoStatus(c)).toContain('acabou o morango');
    expect(mensagemDoStatus(c)).toContain('devolver');
  });
  it('aguardando pagamento e expirado: sem aviso automático', () => {
    expect(mensagemDoStatus({ ...base, status: 'AGUARDANDO_PAGAMENTO' })).toBeNull();
    expect(mensagemDoStatus({ ...base, status: 'EXPIRADO' })).toBeNull();
  });
  it('o link do WhatsApp aceita a mensagem pronta', () => {
    const l = linkWhatsAppCliente('11988887777', 40, 'Olá, Ana!');
    expect(decodeURIComponent(l!.split('text=')[1]!)).toBe('Olá, Ana!');
  });
});
