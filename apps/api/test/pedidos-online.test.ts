import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRAZO_RESERVA_MINUTOS, taxaEntregaProvisoria } from '@frutas/dominio';
import { clienteDeTeste, comToken, novoContexto, type Contexto } from './ajuda.ts';
import { URL_PHP } from './ajudaPhp.ts';
import { GatewaySimulado } from '../src/pagamento/simulado.ts';
import { gatewayPorNome, type GatewayPagamento } from '../src/pagamento/gateway.ts';

/**
 * Loja online integrada ao sistema (doc 20 §3): o site faz o pedido na mesma API, o pedido RESERVA e depois
 * BAIXA o mesmo estoque do caixa, e a loja vê os pedidos no painel. Gateway: o SIMULADO (o real não foi escolhido).
 */

let ctx: Contexto;
let gateway: GatewaySimulado;
let codigoCurto = 100;
const dispositivoId = randomUUID();
let sequencia = 0;
const ONTEM = '2026-11-04';

type Metodo = 'GET' | 'POST' | 'PATCH' | 'OPTIONS';
async function req(token: string | null, method: Metodo, url: string, payload?: unknown, headers: Record<string, string> = {}) {
  const r = await ctx.app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload: payload as object }),
    headers: { ...(token ? comToken(token) : {}), ...headers },
  });
  return { status: r.statusCode, headers: r.headers, texto: r.body, corpo: r.body ? (r.json() as any) : null };
}

async function criarProduto(dados: Record<string, unknown>, compraMilesimos = 0): Promise<string> {
  codigoCurto += 1;
  const r = await req(ctx.tokens.admin, 'POST', '/api/produtos', { codigoCurto, vendidoOnline: true, ...dados });
  expect(r.status, r.texto).toBe(201);
  if (compraMilesimos > 0) {
    const c = await req(ctx.tokens.admin, 'POST', '/api/compras', {
      itens: [{ produtoId: r.corpo.id, quantidadeMilesimos: compraMilesimos }],
    });
    expect(c.status, c.texto).toBe(201);
  }
  return r.corpo.id as string;
}

async function estoque(produtoId: string) {
  const [s] = await ctx.banco.query<{ q: unknown; r: unknown }>(
    'SELECT quantidade_milesimos AS q, reservado_milesimos AS r FROM saldo_estoque WHERE produto_id = $1',
    [produtoId],
  );
  return { saldo: Number(s?.q ?? 0), reservado: Number(s?.r ?? 0) };
}

function novoPedido(itens: { produtoId: string; quantidadeMilesimos: number; [k: string]: unknown }[], over: Record<string, unknown> = {}) {
  return {
    idempotencia: randomUUID(),
    cliente: { nome: 'Maria da Silva', telefone: clienteDeTeste().telefone },
    entrega: { tipo: 'ENTREGA', endereco: 'Rua das Laranjeiras, 123 - Centro' },
    pagamento: 'PIX',
    observacao: 'Bananas não muito maduras',
    itens,
    ...over,
  };
}

// Cada pedido de um endereço diferente: o freio de pedidos novos por IP (loja-01) tem teste próprio abaixo.
let ipDoPedido = 0;
async function pedir(corpo: unknown, ip = `198.18.${Math.floor(++ipDoPedido / 250)}.${(ipDoPedido % 250) + 1}`) {
  const r = await ctx.app.inject({ method: 'POST', url: '/api/loja/pedidos', payload: corpo as object, remoteAddress: ip });
  return { status: r.statusCode, headers: r.headers, texto: r.body, corpo: r.body ? (r.json() as any) : null };
}
const simularPagamento = (codigo: string) => req(null, 'POST', `/api/loja/pedidos/${codigo}/simular-pagamento`);
const webhook = (corpo: unknown, nome = 'simulado') => req(null, 'POST', `/api/loja/webhook/${nome}`, corpo);

async function cobrancaIdDe(codigo: string): Promise<string> {
  const [l] = await ctx.banco.query<{ cobranca_id: string }>('SELECT cobranca_id FROM pedido_online WHERE id = $1', [codigo]);
  return l!.cobranca_id;
}

async function situacaoNoCatalogoDoSite(produtoId: string) {
  const r = await req(null, 'GET', '/api/loja/catalogo');
  return r.corpo.produtos.find((p: any) => p.id === produtoId)?.situacao;
}

function vendaDoCaixa(produtoId: string, quantidadeMilesimos: number, precoUnitarioCentavos: number) {
  sequencia += 1;
  const total = Math.round((precoUnitarioCentavos * quantidadeMilesimos) / 1000);
  return {
    id: randomUUID(),
    sequencia,
    criadaEm: `${ONTEM}T10:00:00-03:00`,
    itens: [{ produtoId, quantidadeMilesimos, precoUnitarioCentavos }],
    pagamentos: [{ forma: 'DINHEIRO', valorCentavos: total, recebidoCentavos: total }],
    totalCentavos: total,
  };
}

beforeAll(async () => {
  gateway = new GatewaySimulado();
  ctx = await novoContexto({ gateway });
});
afterAll(async () => {
  await ctx.fechar();
});

describe('POST /api/loja/pedidos (público)', () => {
  it('cria o pedido, reserva o estoque e devolve a cobrança simulada; o preço vem do cadastro', async () => {
    const banana = await criarProduto({ nome: 'Banana prata', unidade: 'KG', precoCentavos: 699, icone: '🍌' }, 10_000);
    const abacaxi = await criarProduto({ nome: 'Abacaxi pérola', unidade: 'UN', precoCentavos: 899 }, 2_000);
    const antes = Date.now();
    const r = await pedir(
      novoPedido([
        // O site tenta mandar preço: é ignorado (preço = cadastro atual).
        { produtoId: banana, quantidadeMilesimos: 1_500, precoUnitarioCentavos: 1 },
        { produtoId: abacaxi, quantidadeMilesimos: 2_000 },
      ]),
    );
    expect(r.status, r.texto).toBe(201);
    expect(r.headers['access-control-allow-origin']).toBe('*');
    const { pedido, cobranca } = r.corpo;
    const taxa = taxaEntregaProvisoria('ENTREGA');
    expect(pedido).toMatchObject({
      status: 'AGUARDANDO_PAGAMENTO',
      cliente: { nome: 'Maria da Silva' },
      entrega: { tipo: 'ENTREGA', endereco: 'Rua das Laranjeiras, 123 - Centro', taxaCentavos: taxa },
      pagamento: 'PIX',
      subtotalCentavos: 1049 + 1798,
      totalCentavos: 1049 + 1798 + taxa,
      temItemPorPeso: true,
    });
    expect(pedido.codigo).toMatch(/^[0-9a-f-]{36}$/);
    expect(pedido.numero).toBeGreaterThan(0);
    expect(pedido.cliente).toEqual({ nome: 'Maria da Silva' }); // telefone não volta no público
    expect(pedido.itens).toEqual([
      { produtoId: banana, nome: 'Banana prata', icone: '🍌', fotoUrl: null, unidade: 'KG', quantidadeMilesimos: 1_500, precoUnitarioCentavos: 699, totalCentavos: 1049 },
      { produtoId: abacaxi, nome: 'Abacaxi pérola', icone: null, fotoUrl: null, unidade: 'UN', quantidadeMilesimos: 2_000, precoUnitarioCentavos: 899, totalCentavos: 1798 },
    ]);
    const prazo = Date.parse(pedido.reservaAte) - antes;
    expect(prazo).toBeGreaterThan((PRAZO_RESERVA_MINUTOS - 1) * 60_000);
    expect(prazo).toBeLessThan((PRAZO_RESERVA_MINUTOS + 1) * 60_000);
    expect(cobranca).toMatchObject({ gateway: 'simulado', tipo: 'PIX', simulada: true });
    expect(cobranca.copiaECola).toContain('DEMONSTRACAO');
    // Pix simulado: mostra pedido e valor ao escanear, mas não é BR Code (sem cabeçalho EMV): nenhum banco aceita.
    expect(cobranca.copiaECola).toContain(`PEDIDO ${pedido.numero}`);
    expect(cobranca.copiaECola).toContain('NAO PAGAR');
    expect(cobranca.copiaECola.startsWith('000201')).toBe(false);

    // Reserva: saldo intacto, reservado sobe; o site vê o abacaxi esgotado (2 de 2 reservados).
    expect(await estoque(banana)).toEqual({ saldo: 10_000, reservado: 1_500 });
    expect(await estoque(abacaxi)).toEqual({ saldo: 2_000, reservado: 2_000 });
    expect(await situacaoNoCatalogoDoSite(abacaxi)).toBe('ESGOTADO');
    expect(await situacaoNoCatalogoDoSite(banana)).toBe('DISPONIVEL');

    // O nome e o preço ficam CONGELADOS no pedido.
    await req(ctx.tokens.admin, 'PATCH', `/api/produtos/${banana}`, { precoCentavos: 999, nome: 'Banana prata especial' });
    const g = await req(null, 'GET', `/api/loja/pedidos/${pedido.codigo}`);
    expect(g.status).toBe(200);
    expect(g.corpo.pedido.itens[0]).toMatchObject({ nome: 'Banana prata', precoUnitarioCentavos: 699 });
    expect(g.corpo.cobranca).toEqual(cobranca);
  });

  it('retirada não cobra taxa', async () => {
    const p = await criarProduto({ nome: 'Uva', unidade: 'BANDEJA', precoCentavos: 1000 }, 5_000);
    const r = await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 1_000 }], { entrega: { tipo: 'RETIRADA' } }));
    expect(r.status, r.texto).toBe(201);
    expect(r.corpo.pedido.entrega).toEqual({ tipo: 'RETIRADA', endereco: null, taxaCentavos: 0 });
    expect(r.corpo.pedido.totalCentavos).toBe(1000);
  });

  it('é idempotente: reenviar o mesmo pedido devolve o já criado (200) e não reserva de novo', async () => {
    const p = await criarProduto({ nome: 'Pera', unidade: 'UN', precoCentavos: 300 }, 10_000);
    const corpo = novoPedido([{ produtoId: p, quantidadeMilesimos: 3_000 }]);
    const a = await pedir(corpo);
    const b = await pedir(corpo);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.corpo.pedido.codigo).toBe(a.corpo.pedido.codigo);
    expect(b.corpo.cobranca).toEqual(a.corpo.cobranca);
    expect((await estoque(p)).reservado).toBe(3_000);
    const [{ n } = { n: -1 }] = await ctx.banco.query<{ n: number }>('SELECT count(*)::int AS n FROM pedido_online WHERE idempotencia = $1', [
      corpo.idempotencia,
    ]);
    expect(n).toBe(1);
  });

  it('sem estoque: 409 com os produtos indisponíveis, sem revelar saldo, e nada é reservado', async () => {
    const kiwi = await criarProduto({ nome: 'Kiwi', unidade: 'UN', precoCentavos: 250, margemSegurancaMilesimos: 1_000 }, 4_000);
    const fora = await criarProduto({ nome: 'Caixa de laranja', unidade: 'CAIXA', precoCentavos: 6000, vendidoOnline: false }, 5_000);
    const ok = await criarProduto({ nome: 'Melão', unidade: 'UN', precoCentavos: 900 }, 5_000);
    // Kiwi: saldo 4, margem 1 → disponível 3; pedir 4 falha.
    const r = await pedir(
      novoPedido([
        { produtoId: ok, quantidadeMilesimos: 1_000 },
        { produtoId: kiwi, quantidadeMilesimos: 4_000 },
        { produtoId: fora, quantidadeMilesimos: 1_000 },
      ]),
    );
    expect(r.status, r.texto).toBe(409);
    expect(r.headers['access-control-allow-origin']).toBe('*');
    expect(Object.keys(r.corpo).sort()).toEqual(['erro', 'indisponiveis']);
    expect(r.corpo.indisponiveis).toEqual(
      expect.arrayContaining([
        { produtoId: kiwi, nome: 'Kiwi' },
        { produtoId: fora, nome: 'Caixa de laranja' },
      ]),
    );
    expect(r.corpo.indisponiveis).toHaveLength(2);
    expect(r.texto).not.toMatch(/4000|3000|saldo|reservado|margem/i);
    expect(await estoque(ok)).toEqual({ saldo: 5_000, reservado: 0 });

    const exato = await pedir(novoPedido([{ produtoId: kiwi, quantidadeMilesimos: 3_000 }]));
    expect(exato.status, exato.texto).toBe(201);
  });

  it('produto inexistente ou inativo também é indisponível', async () => {
    const inativo = await criarProduto({ nome: 'Caqui', unidade: 'UN', precoCentavos: 400 }, 5_000);
    await ctx.banco.query('UPDATE produto SET ativo = false WHERE id = $1', [inativo]);
    const fantasma = randomUUID();
    const r = await pedir(
      novoPedido([
        { produtoId: inativo, quantidadeMilesimos: 1_000 },
        { produtoId: fantasma, quantidadeMilesimos: 1_000 },
      ]),
    );
    expect(r.status).toBe(409);
    expect(r.corpo.indisponiveis).toEqual(
      expect.arrayContaining([
        { produtoId: inativo, nome: 'Caqui' },
        { produtoId: fantasma, nome: null },
      ]),
    );
  });

  it('unidade não fracionável só aceita quantidade inteira (400)', async () => {
    const p = await criarProduto({ nome: 'Coco verde', unidade: 'UN', precoCentavos: 500 }, 10_000);
    const r = await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 1_500 }]));
    expect(r.status).toBe(400);
    expect(r.corpo.erro).toMatch(/inteira/);
    expect((await estoque(p)).reservado).toBe(0);
  });

  it('corpo inválido: 400 (validarNovoPedido do domínio)', async () => {
    const p = await criarProduto({ nome: 'Ameixa', unidade: 'KG', precoCentavos: 1500 }, 10_000);
    expect((await pedir(novoPedido([]))).status).toBe(400);
    expect((await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 1000 }], { cliente: { nome: 'A', telefone: '123' } }))).status).toBe(400);
    expect((await pedir(novoPedido([{ produtoId: 'nao-e-uuid', quantidadeMilesimos: 1000 }]))).status).toBe(400);
  });

  it('mesmo produto repetido com o id em maiúsculas: 400, nada reservado (injecao-01)', async () => {
    const p = await criarProduto({ nome: 'Lichia', unidade: 'KG', precoCentavos: 2000 }, 2_000);
    const r = await pedir(
      novoPedido([
        { produtoId: p.toLowerCase(), quantidadeMilesimos: 2_000 },
        { produtoId: p.toUpperCase(), quantidadeMilesimos: 2_000 },
      ]),
    );
    expect(r.status, r.texto).toBe(400);
    expect(r.corpo.erro).toMatch(/repetido/);
    expect((await estoque(p)).reservado).toBe(0);
  });

  it('identificador do pedido tem de ser UUID (não adivinhável) (loja-04)', async () => {
    const p = await criarProduto({ nome: 'Carambola', unidade: 'UN', precoCentavos: 300 }, 5_000);
    const r = await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 1_000 }], { idempotencia: 'victimkey-123456' }));
    expect(r.status, r.texto).toBe(400);
  });

  it.runIf(URL_PHP)('nome e endereço sem caracteres de controle nem de direção (U+202E) (injecao-06)', async () => {
    const p = await criarProduto({ nome: 'Pitanga', unidade: 'UN', precoCentavos: 300 }, 5_000);
    const r = await pedir(
      novoPedido([{ produtoId: p, quantidadeMilesimos: 1_000 }], {
        cliente: { nome: 'Ana\u202Eavlis\u0007', telefone: '(11) 98765-4321' },
        entrega: { tipo: 'ENTREGA', endereco: 'Rua\tA, 1\u2066' },
      }),
    );
    expect(r.status, r.texto).toBe(201);
    expect(r.corpo.pedido.cliente.nome).toBe('Anaavlis');
    expect(r.corpo.pedido.entrega.endereco).toBe('Rua A, 1');
  });

  it.runIf(URL_PHP)('mesma chave com outro telefone: 409 sem devolver os dados do pedido (loja-04)', async () => {
    const p = await criarProduto({ nome: 'Mirtilo', unidade: 'UN', precoCentavos: 900 }, 5_000);
    const corpo = novoPedido([{ produtoId: p, quantidadeMilesimos: 1_000 }]);
    const a = await pedir(corpo);
    expect(a.status, a.texto).toBe(201);
    const outro = await pedir({ ...corpo, cliente: { nome: 'ATACANTE', telefone: '(21) 99999-0000' } });
    expect(outro.status, outro.texto).toBe(409);
    expect(outro.texto).not.toContain(a.corpo.pedido.codigo);
    expect(outro.texto).not.toMatch(/Laranjeiras|Maria/);
    // O dono reenviando (mesmo telefone) continua recebendo o mesmo pedido.
    const dono = await pedir(corpo);
    expect(dono.status).toBe(200);
    expect(dono.corpo.pedido.codigo).toBe(a.corpo.pedido.codigo);
  });

  it.runIf(URL_PHP)('freio por IP: no máximo 10 pedidos novos por hora do mesmo endereço; reenvio não conta (loja-01)', async () => {
    const p = await criarProduto({ nome: 'Framboesa', unidade: 'UN', precoCentavos: 100 }, 100_000);
    const ip = '203.0.113.200';
    // Cada pedido vence antes do próximo: o limite de pedidos AGUARDANDO_PAGAMENTO simultâneos (2 por endereço,
    // loja-01-residual, teste em residuais-pentest.test.ts) não interfere; aqui vale só a contagem por hora.
    const vencer = () =>
      ctx.banco.query("UPDATE pedido_online SET reserva_ate = now() - interval '1 minute' WHERE status = 'AGUARDANDO_PAGAMENTO'");
    const primeiro = novoPedido([{ produtoId: p, quantidadeMilesimos: 1_000 }]);
    expect((await pedir(primeiro, ip)).status).toBe(201);
    await vencer();
    for (let i = 0; i < 9; i++) {
      expect((await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 1_000 }]), ip)).status).toBe(201);
      await vencer();
    }
    const antes = (await estoque(p)).reservado;
    const barrado = await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 1_000 }]), ip);
    expect(barrado.status, barrado.texto).toBe(429);
    expect(Number(barrado.headers['retry-after'])).toBeGreaterThan(0);
    expect((await estoque(p)).reservado).toBe(antes);
    // Reenviar um pedido que já existe não é barrado; outro endereço segue comprando.
    expect((await pedir(primeiro, ip)).status).toBe(200);
    expect((await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 1_000 }]), '203.0.113.201')).status).toBe(201);
  });

  it('libera CORS para POST com Content-Type (preflight)', async () => {
    const r = await req(null, 'OPTIONS', '/api/loja/pedidos', undefined, {
      origin: 'https://ckfrutas.github.io',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type',
    });
    expect(r.status).toBe(204);
    expect(r.headers['access-control-allow-origin']).toBe('*');
    expect(String(r.headers['access-control-allow-methods'])).toContain('POST');
    expect(String(r.headers['access-control-allow-headers']).toLowerCase()).toContain('content-type');
  });
});

describe('GET /api/loja/pedidos/:codigo e expiração', () => {
  it('404 para código desconhecido ou inválido; não existe listagem pública', async () => {
    expect((await req(null, 'GET', `/api/loja/pedidos/${randomUUID()}`)).status).toBe(404);
    expect((await req(null, 'GET', '/api/loja/pedidos/abc')).status).toBe(404);
    expect((await req(null, 'GET', '/api/loja/pedidos')).status).toBe(404);
  });

  it('reserva vencida expira ao ler e devolve o reservado; o site volta a ver disponível', async () => {
    const p = await criarProduto({ nome: 'Lichia', unidade: 'BANDEJA', precoCentavos: 2000 }, 1_000);
    const r = await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 1_000 }]));
    const codigo = r.corpo.pedido.codigo;
    expect(await situacaoNoCatalogoDoSite(p)).toBe('ESGOTADO');
    await ctx.banco.query("UPDATE pedido_online SET reserva_ate = now() - interval '1 minute' WHERE id = $1", [codigo]);

    // A leitura do catálogo já libera os vencidos.
    expect(await situacaoNoCatalogoDoSite(p)).toBe('DISPONIVEL');
    expect(await estoque(p)).toEqual({ saldo: 1_000, reservado: 0 });
    const g = await req(null, 'GET', `/api/loja/pedidos/${codigo}`);
    expect(g.corpo.pedido).toMatchObject({ status: 'EXPIRADO', reservaAte: null });
    const eventos = await ctx.banco.query<{ de: string; para: string; origem: string }>(
      'SELECT de, para, origem FROM evento_pedido_online WHERE pedido_id = $1 ORDER BY quando, id',
      [codigo],
    );
    expect(eventos).toEqual([
      { de: null, para: 'AGUARDANDO_PAGAMENTO', origem: 'SITE' },
      { de: 'AGUARDANDO_PAGAMENTO', para: 'EXPIRADO', origem: 'SISTEMA' },
    ]);
  });
});

describe('pagamento (gateway simulado)', () => {
  it('simular pagamento confirma, baixa o MESMO estoque do caixa (VENDA_ONLINE) e o catálogo do caixa mostra o saldo novo', async () => {
    const p = await criarProduto({ nome: 'Manga palmer', unidade: 'KG', precoCentavos: 899 }, 8_000);
    const r = await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 2_500 }]));
    const codigo = r.corpo.pedido.codigo;

    const s = await simularPagamento(codigo);
    expect(s.status, s.texto).toBe(200);
    expect(s.corpo.pedido.status).toBe('PAGO');
    expect(s.corpo.pedido.reservaAte).toBeNull();
    expect(await estoque(p)).toEqual({ saldo: 5_500, reservado: 0 });

    const movs = await ctx.banco.query<{ tipo: string; delta: unknown; origem_tipo: string; origem_id: string }>(
      `SELECT tipo, delta_milesimos AS delta, origem_tipo, origem_id FROM movimentacao_estoque
        WHERE produto_id = $1 AND tipo <> 'ENTRADA'`,
      [p],
    );
    expect(movs.map((m) => ({ ...m, delta: Number(m.delta) }))).toEqual([
      { tipo: 'VENDA_ONLINE', delta: -2_500, origem_tipo: 'PEDIDO_ONLINE', origem_id: codigo },
    ]);

    const caixa = await req(ctx.tokens.operador, 'GET', '/api/caixa/catalogo');
    expect(caixa.corpo.produtos.find((x: any) => x.id === p).saldoMilesimos).toBe(5_500);

    // Simular de novo não baixa outra vez.
    expect((await simularPagamento(codigo)).corpo.pedido.status).toBe('PAGO');
    expect((await estoque(p)).saldo).toBe(5_500);
  });

  it('webhook repetido não baixa duas vezes; cada aviso fica registrado', async () => {
    const p = await criarProduto({ nome: 'Goiaba', unidade: 'KG', precoCentavos: 799 }, 5_000);
    const codigo = (await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 1_000 }]))).corpo.pedido.codigo;
    const cobrancaId = await cobrancaIdDe(codigo);
    gateway.marcarPago(cobrancaId);
    for (let i = 0; i < 3; i++) {
      const w = await webhook({ cobrancaId, evento: 'pagamento' });
      expect(w.status, w.texto).toBe(200);
    }
    expect((await req(null, 'GET', `/api/loja/pedidos/${codigo}`)).corpo.pedido.status).toBe('PAGO');
    expect(await estoque(p)).toEqual({ saldo: 4_000, reservado: 0 });
    const [{ n } = { n: -1 }] = await ctx.banco.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM movimentacao_estoque WHERE origem_id = $1 AND tipo = 'VENDA_ONLINE'",
      [codigo],
    );
    expect(n).toBe(1);
    const [{ avisos } = { avisos: -1 }] = await ctx.banco.query<{ avisos: number }>(
      'SELECT count(*)::int AS avisos FROM evento_gateway WHERE cobranca_id = $1',
      [cobrancaId],
    );
    expect(avisos).toBe(3);
  });

  it.runIf(URL_PHP)('webhook: aviso irreconhecível ou de cobrança desconhecida não grava nada; corpo grande = 413 (loja-02)', async () => {
    const contar = async () =>
      Number((await ctx.banco.query<{ n: unknown }>('SELECT count(*) AS n FROM evento_gateway'))[0]?.n ?? -1);
    const antes = await contar();
    for (let i = 0; i < 3; i++) expect((await webhook({ garbage: 'xxx' })).status).toBe(200);
    expect((await webhook({ cobrancaId: 'nao-existe-123', evento: 'pagamento' })).corpo.resultado).toBe('DESCONHECIDA');
    const grande = await webhook({ cobrancaId: 'x', lixo: 'a'.repeat(100_000) });
    expect(grande.status).toBe(413);
    expect(await contar()).toBe(antes);
  });

  it('webhook com corpo mentiroso NÃO confirma: só vale o que o gateway responde na consulta', async () => {
    const p = await criarProduto({ nome: 'Pitaya', unidade: 'UN', precoCentavos: 1500 }, 5_000);
    const codigo = (await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 1_000 }]))).corpo.pedido.codigo;
    const cobrancaId = await cobrancaIdDe(codigo);
    const w = await webhook({ cobrancaId, status: 'PAGO', pago: true, valorCentavos: 1500 });
    expect(w.status).toBe(200);
    expect((await req(null, 'GET', `/api/loja/pedidos/${codigo}`)).corpo.pedido.status).toBe('AGUARDANDO_PAGAMENTO');
    expect(await estoque(p)).toEqual({ saldo: 5_000, reservado: 1_000 });
    const [ev] = await ctx.banco.query<{ resultado: string }>('SELECT resultado FROM evento_gateway WHERE cobranca_id = $1', [
      cobrancaId,
    ]);
    expect(ev!.resultado).toBe('PENDENTE');

    // Aviso de cobrança desconhecida ou de outro gateway: sem efeito.
    expect((await webhook({ cobrancaId: 'nao-existe' })).status).toBe(200);
    expect((await webhook({ cobrancaId }, 'mercadopago')).status).toBe(404);
  });

  it('pagamento que chega depois da reserva expirar: confirma mesmo assim (PROVISÓRIO Q-010)', async () => {
    const p = await criarProduto({ nome: 'Caju', unidade: 'BANDEJA', precoCentavos: 1200 }, 3_000);
    const codigo = (await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 2_000 }]))).corpo.pedido.codigo;
    await ctx.banco.query("UPDATE pedido_online SET reserva_ate = now() - interval '1 minute' WHERE id = $1", [codigo]);
    expect((await req(null, 'GET', `/api/loja/pedidos/${codigo}`)).corpo.pedido.status).toBe('EXPIRADO');
    gateway.marcarPago(await cobrancaIdDe(codigo));
    await webhook({ cobrancaId: await cobrancaIdDe(codigo) });
    expect((await req(null, 'GET', `/api/loja/pedidos/${codigo}`)).corpo.pedido.status).toBe('PAGO');
    expect(await estoque(p)).toEqual({ saldo: 1_000, reservado: 0 });
  });

  it('pagamento de pedido cancelado não volta a PAGO: fica marcado para estorno manual (Q-015)', async () => {
    const p = await criarProduto({ nome: 'Jabuticaba', unidade: 'KG', precoCentavos: 1800 }, 3_000);
    const codigo = (await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 1_000 }]))).corpo.pedido.codigo;
    const c = await req(ctx.tokens.operador, 'POST', `/api/pedidos/${codigo}/status`, { status: 'CANCELADO', motivo: 'cliente desistiu' });
    expect(c.status, c.texto).toBe(200);
    expect(await estoque(p)).toEqual({ saldo: 3_000, reservado: 0 });
    gateway.marcarPago(await cobrancaIdDe(codigo));
    await webhook({ cobrancaId: await cobrancaIdDe(codigo) });
    await webhook({ cobrancaId: await cobrancaIdDe(codigo) });
    const g = await req(ctx.tokens.admin, 'GET', `/api/pedidos/${codigo}`);
    expect(g.corpo).toMatchObject({ status: 'CANCELADO', estornoPendente: true });
    expect(g.corpo.eventos.filter((e: any) => /estorno/i.test(e.detalhe ?? ''))).toHaveLength(1);
    expect(await estoque(p)).toEqual({ saldo: 3_000, reservado: 0 });
  });

  it('simular-pagamento não existe com gateway real (404)', async () => {
    const falso: GatewayPagamento = {
      nome: 'falso',
      simulado: false,
      async criarCobranca(p) {
        return { id: `f-${p.codigo}`, publica: { gateway: 'falso', tipo: 'CARTAO', urlPagamento: null, simulada: false } };
      },
      async consultarCobranca() {
        return 'PENDENTE';
      },
      idDaCobrancaNoAviso: () => null,
    };
    const outro = await novoContexto({ gateway: falso });
    try {
      const r = await outro.app.inject({ method: 'POST', url: `/api/loja/pedidos/${randomUUID()}/simular-pagamento` });
      expect(r.statusCode).toBe(404);
    } finally {
      await outro.fechar();
    }
  }, 30_000); // sobe um contexto inteiro (banco + 3 logins): com a máquina carregada passa dos 5 s padrão

  it('seleção do gateway por PAGAMENTO_GATEWAY: padrão simulado; desconhecido é erro claro', () => {
    expect(gatewayPorNome(undefined).nome).toBe('simulado');
    expect(gatewayPorNome('').nome).toBe('simulado');
    expect(gatewayPorNome('simulado').simulado).toBe(true);
    expect(() => gatewayPorNome('pagseguro')).toThrow(/PAGAMENTO_GATEWAY/);
  });
});

describe('painel de pedidos (retaguarda)', () => {
  it('lista com permissão (telefone, endereço, itens, eventos), mais recentes primeiro; recusa sem permissão', async () => {
    const p = await criarProduto({ nome: 'Tangerina', unidade: 'KG', precoCentavos: 599 }, 10_000);
    const a = (await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 1_000 }]))).corpo.pedido;
    const b = (await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 2_000 }], { cliente: { nome: 'João', telefone: '11912345678' } }))).corpo.pedido;
    await simularPagamento(b.codigo);

    expect((await req(null, 'GET', '/api/pedidos')).status).toBe(401);
    expect((await req(ctx.tokens.consulta, 'GET', '/api/pedidos')).status).toBe(403);
    expect((await req(ctx.tokens.consulta, 'GET', '/api/pedidos/resumo')).status).toBe(403);

    const todos = await req(ctx.tokens.operador, 'GET', '/api/pedidos');
    expect(todos.status, todos.texto).toBe(200);
    const numeros = todos.corpo.pedidos.map((x: any) => x.numero);
    expect(numeros).toEqual([...numeros].sort((x: number, y: number) => y - x));

    const pagos = await req(ctx.tokens.operador, 'GET', '/api/pedidos?status=PAGO');
    const item = pagos.corpo.pedidos.find((x: any) => x.id === b.codigo);
    expect(pagos.corpo.pedidos.every((x: any) => x.status === 'PAGO')).toBe(true);
    expect(item).toMatchObject({
      numero: b.numero,
      status: 'PAGO',
      cliente: { nome: 'João', telefone: '11912345678' },
      entrega: { tipo: 'ENTREGA', endereco: 'Rua das Laranjeiras, 123 - Centro' },
      observacao: 'Bananas não muito maduras',
      proximosStatus: ['SEPARANDO', 'CANCELADO'],
      estornoPendente: false,
      cobranca: { gateway: 'simulado', simulada: true },
    });
    expect(item.pagoEm).toBeTruthy();
    expect(item.itens).toHaveLength(1);
    expect(item.eventos.map((e: any) => [e.para, e.quem])).toEqual([
      ['AGUARDANDO_PAGAMENTO', 'SITE'],
      ['PAGO', 'GATEWAY'],
    ]);
    expect(pagos.corpo.pedidos.some((x: any) => x.id === a.codigo)).toBe(false);

    const desde = await req(ctx.tokens.operador, 'GET', `/api/pedidos?desde=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`);
    expect(desde.corpo.pedidos).toEqual([]);
    expect((await req(ctx.tokens.operador, 'GET', '/api/pedidos?status=XYZ')).status).toBe(400);

    const um = await req(ctx.tokens.admin, 'GET', `/api/pedidos/${b.codigo}`);
    expect(um.status).toBe(200);
    expect(um.corpo.id).toBe(b.codigo);
    expect((await req(ctx.tokens.admin, 'GET', `/api/pedidos/${randomUUID()}`)).status).toBe(404);
  });

  it('resumo: contagem por status e total pago hoje (pedidos online não viram linha em venda)', async () => {
    const antes = (await req(ctx.tokens.operador, 'GET', '/api/pedidos/resumo')).corpo;
    const p = await criarProduto({ nome: 'Carambola', unidade: 'UN', precoCentavos: 350 }, 10_000);
    const ped = (await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 2_000 }], { entrega: { tipo: 'RETIRADA' } }))).corpo.pedido;
    await simularPagamento(ped.codigo);
    const r = await req(ctx.tokens.operador, 'GET', '/api/pedidos/resumo');
    expect(r.status).toBe(200);
    expect(r.corpo.porStatus.PAGO).toBe(antes.porStatus.PAGO + 1);
    expect(r.corpo.novosASeparar).toBe(r.corpo.porStatus.PAGO);
    expect(r.corpo.totalPagoHojeCentavos).toBe(antes.totalPagoHojeCentavos + 700);
    expect(r.corpo.quantidadePagosHoje).toBe(antes.quantidadePagosHoje + 1);
    const [{ n } = { n: -1 }] = await ctx.banco.query<{ n: number }>("SELECT count(*)::int AS n FROM venda WHERE canal = 'ONLINE'");
    expect(n).toBe(0);
  });

  it('fluxo da loja: PAGO → SEPARANDO → A_CAMINHO → ENTREGUE, com eventos do usuário; transições inválidas = 400', async () => {
    const p = await criarProduto({ nome: 'Abacate', unidade: 'KG', precoCentavos: 899 }, 10_000);
    const codigo = (await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 1_000 }]))).corpo.pedido.codigo;
    const mudar = (status: string, token = ctx.tokens.operador, motivo?: string) =>
      req(token, 'POST', `/api/pedidos/${codigo}/status`, { status, ...(motivo ? { motivo } : {}) });

    expect((await mudar('SEPARANDO')).status).toBe(400); // ainda não pago
    expect((await mudar('PAGO')).status).toBe(400); // pagamento é do sistema
    expect((await mudar('QUALQUER')).status).toBe(400);
    expect((await mudar('SEPARANDO', ctx.tokens.consulta)).status).toBe(403);
    await simularPagamento(codigo);
    expect((await mudar('ENTREGUE')).status).toBe(400);
    expect((await mudar('PRONTO_RETIRADA')).status).toBe(400); // é entrega, não retirada
    const s = await mudar('SEPARANDO');
    expect(s.status, s.texto).toBe(200);
    expect(s.corpo.status).toBe('SEPARANDO');
    expect((await mudar('A_CAMINHO')).status).toBe(200);
    const e = await mudar('ENTREGUE');
    expect(e.corpo.status).toBe('ENTREGUE');
    expect(e.corpo.eventos.at(-1)).toMatchObject({ de: 'A_CAMINHO', para: 'ENTREGUE', quem: 'Funcionário' });
    expect((await mudar('CANCELADO', ctx.tokens.admin, 'tarde demais')).status).toBe(400);
    // Status no público também acompanha.
    expect((await req(null, 'GET', `/api/loja/pedidos/${codigo}`)).corpo.pedido.status).toBe('ENTREGUE');
  });

  it('cancelar pedido pago devolve o estoque (CANCELAMENTO_VENDA) e marca estorno do pagamento pendente', async () => {
    const p = await criarProduto({ nome: 'Ameixa seca', unidade: 'UN', precoCentavos: 500 }, 5_000);
    const codigo = (await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 2_000 }]))).corpo.pedido.codigo;
    await simularPagamento(codigo);
    expect((await estoque(p)).saldo).toBe(3_000);
    expect((await req(ctx.tokens.operador, 'POST', `/api/pedidos/${codigo}/status`, { status: 'CANCELADO' })).status).toBe(400); // motivo
    const c = await req(ctx.tokens.operador, 'POST', `/api/pedidos/${codigo}/status`, { status: 'CANCELADO', motivo: 'sem entregador hoje' });
    expect(c.status, c.texto).toBe(200);
    expect(c.corpo).toMatchObject({
      status: 'CANCELADO',
      estornoPendente: true,
      cancelamento: { motivo: 'sem entregador hoje', por: 'Funcionário' },
    });
    expect(await estoque(p)).toEqual({ saldo: 5_000, reservado: 0 });
    const [mov] = await ctx.banco.query<{ delta: unknown }>(
      "SELECT delta_milesimos AS delta FROM movimentacao_estoque WHERE origem_id = $1 AND tipo = 'CANCELAMENTO_VENDA'",
      [codigo],
    );
    expect(Number(mov!.delta)).toBe(2_000);
  });
});

describe('caixa e site disputando o mesmo produto', () => {
  it('site pagou tudo e o caixa vende offline depois: saldo negativo vira conflito, nada quebra', async () => {
    const p = await criarProduto({ nome: 'Limão taiti', unidade: 'UN', precoCentavos: 100 }, 2_000);
    const codigo = (await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 2_000 }]))).corpo.pedido.codigo;
    await simularPagamento(codigo);
    expect((await estoque(p)).saldo).toBe(0);
    const v = vendaDoCaixa(p, 1_000, 100);
    const s = await req(ctx.tokens.operador, 'POST', '/api/vendas/sincronizar', { dispositivoId, vendas: [v] });
    expect(s.status, s.texto).toBe(200);
    expect(s.corpo.resultados[0].status).toBe('APLICADA');
    expect(s.corpo.resultados[0].conflitos.map((c: any) => c.tipo)).toContain('ESTOQUE_NEGATIVO');
    expect((await estoque(p)).saldo).toBe(-1_000);
    expect(await situacaoNoCatalogoDoSite(p)).toBe('ESGOTADO');
  });

  it('caixa vende o que estava reservado e o pagamento chega: confirma e registra ESTOQUE_NEGATIVO do pedido', async () => {
    const p = await criarProduto({ nome: 'Maracujá doce', unidade: 'UN', precoCentavos: 300 }, 2_000);
    const codigo = (await pedir(novoPedido([{ produtoId: p, quantidadeMilesimos: 2_000 }]))).corpo.pedido.codigo;
    const s = await req(ctx.tokens.operador, 'POST', '/api/vendas/sincronizar', { dispositivoId, vendas: [vendaDoCaixa(p, 1_000, 300)] });
    expect(s.corpo.resultados[0].status).toBe('APLICADA');
    expect(await estoque(p)).toEqual({ saldo: 1_000, reservado: 2_000 });

    const pg = await simularPagamento(codigo);
    expect(pg.corpo.pedido.status).toBe('PAGO');
    expect(await estoque(p)).toEqual({ saldo: -1_000, reservado: 0 });
    const conflitos = await ctx.banco.query<{ tipo: string; referencia_tipo: string }>(
      'SELECT tipo, referencia_tipo FROM conflito WHERE referencia_id = $1',
      [codigo],
    );
    expect(conflitos).toEqual([{ tipo: 'ESTOQUE_NEGATIVO', referencia_tipo: 'PEDIDO_ONLINE' }]);
  });
});
