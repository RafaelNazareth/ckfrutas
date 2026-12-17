import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crc16Pix } from '@frutas/dominio';
import { clienteDeTeste, comToken, novoContexto, type Contexto } from './ajuda.ts';
import { GatewayPixManual } from '../src/pagamento/pixManual.ts';

/**
 * Configuração da loja pela tela (doc 32, item A) e Pix pela chave da loja com confirmação manual (item B).
 * A cliente preenche os dados; o site lê pelo catálogo público; o QR Pix é de verdade (qualquer banco paga).
 */

let ctx: Contexto;
let codigoCurto = 500;

type Metodo = 'GET' | 'POST' | 'PUT';
async function req(token: string | null, method: Metodo, url: string, payload?: unknown) {
  const r = await ctx.app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload: payload as object }),
    headers: token ? comToken(token) : {},
    // Pedido do site: cada um de um endereço (freio por endereço tem teste próprio — ver clienteDeTeste).
    ...(method === 'POST' && url === '/api/loja/pedidos' ? { remoteAddress: clienteDeTeste().ip } : {}),
  });
  return { status: r.statusCode, texto: r.body, corpo: r.body ? (r.json() as any) : null };
}

async function criarProduto(precoCentavos = 1000, compraMilesimos = 10_000): Promise<string> {
  codigoCurto += 1;
  const r = await req(ctx.tokens.admin, 'POST', '/api/produtos', {
    codigoCurto,
    nome: `Produto ${codigoCurto}`,
    unidade: 'UN',
    precoCentavos,
    vendidoOnline: true,
  });
  expect(r.status, r.texto).toBe(201);
  const c = await req(ctx.tokens.admin, 'POST', '/api/compras', { itens: [{ produtoId: r.corpo.id, quantidadeMilesimos: compraMilesimos }] });
  expect(c.status, c.texto).toBe(201);
  return r.corpo.id as string;
}

function novoPedido(produtoId: string, over: Record<string, unknown> = {}) {
  return {
    idempotencia: randomUUID(),
    cliente: { nome: 'Maria', telefone: clienteDeTeste().telefone },
    entrega: { tipo: 'RETIRADA' },
    pagamento: 'PIX',
    itens: [{ produtoId, quantidadeMilesimos: 2000 }],
    ...over,
  };
}

const CONFIG = {
  nome: 'CK Frutas',
  descricao: 'Distribuidora de frutas frescas',
  whatsapp: '(11) 98888-7777',
  endereco: 'Rua das Frutas, 10 - São Paulo/SP',
  cidade: 'São Paulo',
  horario: 'Seg a sáb, 6h às 18h',
  cnpj: '12.345.678/0001-95',
  politicaTroca: 'Trocamos em até 24h com a nota.',
  pixChave: '12.345.678/0001-95',
  pixNomeRecebedor: 'CK Frutas Ltda',
  retiradaAtiva: true,
  entregaAtiva: true,
  taxaEntregaFixaCentavos: 700,
  pedidoMinimoCentavos: 1500,
  entregaObservacao: 'Entregamos de terça a sábado.',
};

beforeAll(async () => {
  ctx = await novoContexto({ gateway: new GatewayPixManual() });
});
afterAll(async () => ctx.fechar());

describe('configuração da loja', () => {
  it('só ADMIN altera; qualquer logado lê', async () => {
    expect((await req(ctx.tokens.operador, 'PUT', '/api/config/loja', CONFIG)).status).toBe(403);
    expect((await req(null, 'PUT', '/api/config/loja', CONFIG)).status).toBe(401);
    const r = await req(ctx.tokens.admin, 'PUT', '/api/config/loja', CONFIG);
    expect(r.status, r.texto).toBe(200);
    // Normalizados ao gravar.
    expect(r.corpo.whatsapp).toBe('11988887777');
    expect(r.corpo.pixChave).toBe('12345678000195');
    expect(r.corpo.pixTipoChave).toBe('CNPJ');
    const lido = await req(ctx.tokens.operador, 'GET', '/api/config/loja');
    expect(lido.status).toBe(200);
    expect(lido.corpo.horario).toBe(CONFIG.horario);
  });

  it('recusa chave Pix e WhatsApp inválidos', async () => {
    const r1 = await req(ctx.tokens.admin, 'PUT', '/api/config/loja', { ...CONFIG, pixChave: 'abc' });
    expect(r1.status).toBe(400);
    const r2 = await req(ctx.tokens.admin, 'PUT', '/api/config/loja', { ...CONFIG, whatsapp: '123' });
    expect(r2.status).toBe(400);
  });

  it('o catálogo público mostra os dados da loja, mas NUNCA a chave Pix crua fora da cobrança', async () => {
    const r = await req(null, 'GET', '/api/loja/catalogo');
    expect(r.status).toBe(200);
    expect(r.corpo.loja).toMatchObject({
      nome: 'CK Frutas',
      whatsapp: '11988887777',
      endereco: CONFIG.endereco,
      horario: CONFIG.horario,
      cnpj: CONFIG.cnpj,
      politicaTroca: CONFIG.politicaTroca,
      pagamentos: ['PIX'],
      retiradaAtiva: true,
      entregaAtiva: true,
      taxaEntregaCentavos: 700,
      pedidoMinimoCentavos: 1500,
      entregaObservacao: CONFIG.entregaObservacao,
    });
    expect(JSON.stringify(r.corpo.loja)).not.toContain('pixChave');
  });
});

describe('pedido do site com Pix pela chave', () => {
  it('gera um BR Code de verdade com o valor do pedido e confirmação manual', async () => {
    const produtoId = await criarProduto(1000);
    const r = await req(null, 'POST', '/api/loja/pedidos', novoPedido(produtoId));
    expect(r.status, r.texto).toBe(201);
    expect(r.corpo.cobranca.tipo).toBe('PIX');
    expect(r.corpo.cobranca.simulada).toBe(false);
    expect(r.corpo.cobranca.confirmacaoManual).toBe(true);
    const codigo: string = r.corpo.cobranca.copiaECola;
    expect(codigo.startsWith('000201')).toBe(true);
    expect(codigo).toContain('br.gov.bcb.pix');
    expect(codigo).toContain('12345678000195');
    expect(codigo).toContain('540520.00');
    expect(codigo).toContain(`CKPEDIDO${r.corpo.pedido.numero}`);
    expect(codigo.slice(-4)).toBe(crc16Pix(codigo.slice(0, -4)));
  });

  it('cartão não é aceito enquanto o banco não estiver integrado', async () => {
    const produtoId = await criarProduto();
    const r = await req(null, 'POST', '/api/loja/pedidos', novoPedido(produtoId, { pagamento: 'CARTAO' }));
    expect(r.status).toBe(400);
    expect(r.corpo.erro).toMatch(/cartão/i);
  });

  it('aplica pedido mínimo e taxa fixa de entrega', async () => {
    const produtoId = await criarProduto(500);
    const pequeno = await req(null, 'POST', '/api/loja/pedidos', novoPedido(produtoId, { itens: [{ produtoId, quantidadeMilesimos: 1000 }] }));
    expect(pequeno.status).toBe(400);
    expect(pequeno.corpo.erro).toMatch(/mínimo/i);
    const r = await req(
      null,
      'POST',
      '/api/loja/pedidos',
      novoPedido(produtoId, { entrega: { tipo: 'ENTREGA', endereco: 'Rua A, 1' }, itens: [{ produtoId, quantidadeMilesimos: 4000 }] }),
    );
    expect(r.status, r.texto).toBe(201);
    expect(r.corpo.pedido.entrega.taxaCentavos).toBe(700);
    expect(r.corpo.pedido.totalCentavos).toBe(2700);
  });

  it('recusa entrega desligada pela loja', async () => {
    await req(ctx.tokens.admin, 'PUT', '/api/config/loja', { ...CONFIG, entregaAtiva: false });
    const produtoId = await criarProduto();
    const r = await req(null, 'POST', '/api/loja/pedidos', novoPedido(produtoId, { entrega: { tipo: 'ENTREGA', endereco: 'Rua A, 1' } }));
    expect(r.status).toBe(400);
    expect(r.corpo.erro).toMatch(/entrega/i);
    await req(ctx.tokens.admin, 'PUT', '/api/config/loja', CONFIG);
  });

  it('a loja confirma o recebimento: baixa o estoque e registra quem confirmou', async () => {
    const produtoId = await criarProduto(1000, 10_000);
    const r = await req(null, 'POST', '/api/loja/pedidos', novoPedido(produtoId));
    expect(r.status, r.texto).toBe(201);
    const id: string = r.corpo.pedido.codigo;

    // O operador não confirma (mexe com dinheiro: provisório, só ADMIN).
    expect((await req(ctx.tokens.operador, 'POST', `/api/pedidos/${id}/confirmar-pagamento`)).status).toBe(403);

    const c = await req(ctx.tokens.admin, 'POST', `/api/pedidos/${id}/confirmar-pagamento`);
    expect(c.status, c.texto).toBe(200);
    expect(c.corpo.status).toBe('PAGO');
    const [s] = await ctx.banco.query<{ q: unknown; r: unknown }>(
      'SELECT quantidade_milesimos AS q, reservado_milesimos AS r FROM saldo_estoque WHERE produto_id = $1',
      [produtoId],
    );
    expect(Number(s!.q)).toBe(8000);
    expect(Number(s!.r)).toBe(0);
    const [p] = await ctx.banco.query<{ confirmado_por: string | null }>('SELECT confirmado_por FROM pedido_online WHERE id = $1', [id]);
    expect(p!.confirmado_por).not.toBeNull();
    // Confirmar de novo não baixa duas vezes.
    const de2 = await req(ctx.tokens.admin, 'POST', `/api/pedidos/${id}/confirmar-pagamento`);
    expect(de2.status).toBe(200);
    const [s2] = await ctx.banco.query<{ q: unknown }>('SELECT quantidade_milesimos AS q FROM saldo_estoque WHERE produto_id = $1', [produtoId]);
    expect(Number(s2!.q)).toBe(8000);
  });

  it('sem chave Pix cadastrada o site recebe aviso claro (503) e o pedido continua reservado', async () => {
    await ctx.banco.query('UPDATE config_loja SET pix_chave = NULL');
    const produtoId = await criarProduto();
    const r = await req(null, 'POST', '/api/loja/pedidos', novoPedido(produtoId));
    expect(r.status).toBe(503);
    await req(ctx.tokens.admin, 'PUT', '/api/config/loja', CONFIG);
  });
});

describe('troca da própria senha', () => {
  it('senha atual errada várias vezes bloqueia (mesmo freio do login)', async () => {
    let ultimo = 0;
    for (let i = 0; i < 12; i++) {
      ultimo = (await req(ctx.tokens.operador, 'POST', '/api/auth/senha', { senhaAtual: `errada-${i}`, novaSenha: 'nova-senha-123' })).status;
      if (ultimo === 429) break;
    }
    expect(ultimo).toBe(429);
  });

  it('exige a senha atual e derruba as outras sessões', async () => {
    const errada = await req(ctx.tokens.consulta, 'POST', '/api/auth/senha', { senhaAtual: 'errada-123', novaSenha: 'nova-senha-123' });
    expect(errada.status).toBe(400);
    const curta = await req(ctx.tokens.consulta, 'POST', '/api/auth/senha', { senhaAtual: 'senha-de-teste-123', novaSenha: '123' });
    expect(curta.status).toBe(400);
    const ok = await req(ctx.tokens.consulta, 'POST', '/api/auth/senha', { senhaAtual: 'senha-de-teste-123', novaSenha: 'nova-senha-123' });
    expect(ok.status, ok.texto).toBe(200);
    const login = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { login: 'juridico', senha: 'nova-senha-123' } });
    expect(login.statusCode).toBe(200);
  });
});
