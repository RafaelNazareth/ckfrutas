import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { classificarErroBanco } from '../src/errosBanco.ts';
import { criarUsuario } from '../src/rotas/usuarios.ts';
import { bancoComFalhas, comToken, erroPg, novoContexto, type Contexto, type Injetor } from './ajuda.ts';

/**
 * Robustez da sincronização de vendas do caixa (doc 11 §11.4).
 * Princípio: a venda offline é um fato — nunca perder sem rastro, nunca duplicar, nunca travar a fila.
 */

let ctx: Contexto;
let falhas: Injetor;
const logs: string[] = [];
let morango: { id: string }; // BANDEJA, R$ 12,00
let laranja: { id: string }; // KG, R$ 7,99
let ids: { admin: string; operador: string };

const instante = (dia = '2026-11-04', hora = '10:00') => `${dia}T${hora}:00-03:00`;

async function req(token: string | null, method: 'GET' | 'POST', url: string, payload?: unknown) {
  const r = await ctx.app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload: payload as object }),
    headers: token ? comToken(token) : {},
  });
  return { status: r.statusCode, corpo: r.body ? (r.json() as any) : null, headers: r.headers };
}

/** Cada teste usa o seu próprio caixa, para a sequência não interferir entre testes. */
function novoCaixa() {
  const dispositivoId = randomUUID();
  let seq = 0;
  return {
    dispositivoId,
    venda(over: Record<string, unknown> = {}): Record<string, any> {
      seq += 1;
      return {
        id: randomUUID(),
        sequencia: seq,
        criadaEm: instante(),
        itens: [{ produtoId: morango.id, quantidadeMilesimos: 1000, precoUnitarioCentavos: 1200 }],
        pagamentos: [{ forma: 'PIX', valorCentavos: 1200, contaRecebimento: 'C6' }],
        totalCentavos: 1200,
        ...over,
      };
    },
    sincronizar(vendas: unknown[], token = ctx.tokens.operador, outroDispositivo?: string) {
      return req(token, 'POST', '/api/vendas/sincronizar', {
        dispositivoId: outroDispositivo ?? dispositivoId,
        dispositivoNome: 'Caixa robustez',
        vendas,
      });
    },
  };
}

const operacao = async (id: string) =>
  (await ctx.banco.query<{ resultado: string; motivo: string | null; payload: any; hash_payload: string }>(
    'SELECT resultado, motivo, payload, hash_payload FROM operacao_recebida WHERE id = $1',
    [id],
  ))[0];
const conflitosDe = async (id: string) =>
  ctx.banco.query<{ tipo: string; descricao: string; payload: any; hash_payload: string | null }>(
    'SELECT tipo, descricao, payload, hash_payload FROM conflito WHERE referencia_id = $1 ORDER BY criado_em, tipo',
    [id],
  );
const contarVendas = async (id: string) =>
  Number((await ctx.banco.query<{ n: unknown }>('SELECT count(*) AS n FROM venda WHERE id = $1', [id]))[0]?.n);
const saldo = async (produtoId: string) =>
  Number(
    (await ctx.banco.query<{ q: unknown }>('SELECT quantidade_milesimos AS q FROM saldo_estoque WHERE produto_id = $1', [produtoId]))[0]?.q ?? 0,
  );

/** Faz o comando que casar com `padrao` falhar com o SQLSTATE dado (`vezes` vezes; Infinity = sempre). */
function falharEm(padrao: RegExp, code: string, vezes = 1, filtro: (params: unknown[]) => boolean = () => true) {
  let restantes = vezes;
  let chamadas = 0;
  falhas.antes = (sql, params) => {
    if (!padrao.test(sql) || !filtro(params)) return;
    chamadas += 1;
    if (restantes > 0) {
      restantes -= 1;
      throw erroPg(code);
    }
  };
  return { chamadas: () => chamadas };
}

beforeAll(async () => {
  ctx = await novoContexto({
    envolverBanco: (b) => {
      const f = bancoComFalhas(b);
      falhas = f.injetor;
      return f.banco;
    },
    logger: { level: 'warn', stream: { write: (linha: string) => void logs.push(linha) } },
  });
  const criar = async (dados: Record<string, unknown>) => {
    const r = await req(ctx.tokens.admin, 'POST', '/api/produtos', dados);
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    return r.corpo as { id: string };
  };
  morango = await criar({ codigoCurto: 1, nome: 'Morango', unidade: 'BANDEJA', precoCentavos: 1200 });
  laranja = await criar({ codigoCurto: 2, nome: 'Laranja pera', unidade: 'KG', precoCentavos: 799 });
  const compra = await req(ctx.tokens.admin, 'POST', '/api/compras', {
    itens: [
      { produtoId: morango.id, quantidadeMilesimos: 10_000_000 },
      { produtoId: laranja.id, quantidadeMilesimos: 10_000_000 },
    ],
  });
  expect(compra.status, JSON.stringify(compra.corpo)).toBe(201);
  const usuarios = await ctx.banco.query<{ id: string; login: string }>('SELECT id, login FROM usuario');
  ids = {
    admin: usuarios.find((u) => u.login === 'ketlyn')!.id,
    operador: usuarios.find((u) => u.login === 'caixa1')!.id,
  };
});
afterEach(() => {
  falhas.limpar();
  logs.length = 0;
});
afterAll(async () => {
  await ctx.fechar();
});

describe('classificarErroBanco', () => {
  it('transitórios: conexão (08), conflito de transação (40, inclui 40P01/40001), recursos (53), admin shutdown (57P01)', () => {
    for (const c of ['08000', '08006', '40001', '40P01', '53300', '53200', '57P01', '57P02', '57P03', '55P03']) {
      expect(classificarErroBanco(erroPg(c)), c).toBe('TRANSITORIO');
    }
  });
  it('dados (22 e 23, exceto 23505), duplicado (23505), resto desconhecido', () => {
    for (const c of ['22001', '22003', '22008', '22021', '22P05', '23502', '23503', '23514']) {
      expect(classificarErroBanco(erroPg(c)), c).toBe('DADOS');
    }
    expect(classificarErroBanco(erroPg('23505'))).toBe('DUPLICADO');
    expect(classificarErroBanco(erroPg('42P01'))).toBeNull();
    expect(classificarErroBanco(new Error('x'))).toBeNull();
    expect(classificarErroBanco(null)).toBeNull();
  });
});

describe('1. erros do banco durante o lote', () => {
  it('(a) erro transitório (40P01) uma vez: tenta de novo e aplica, sem duplicar', async () => {
    const caixa = novoCaixa();
    const v = caixa.venda();
    const antes = await saldo(morango.id);
    const f = falharEm(/INSERT INTO venda /, '40P01', 1);
    const r = await caixa.sincronizar([v]);
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.resultados[0]).toMatchObject({ id: v.id, status: 'APLICADA' });
    expect(f.chamadas()).toBe(2);
    expect(await contarVendas(v.id)).toBe(1);
    expect(await saldo(morango.id)).toBe(antes - 1000);
  });

  it('(a) erro transitório persistente: 503 ao lote com mensagem clara e log; reenvio depois aplica o resto e não duplica', async () => {
    const caixa = novoCaixa();
    const v1 = caixa.venda();
    const v2 = caixa.venda();
    const v3 = caixa.venda();
    const f = falharEm(/INSERT INTO venda /, '40001', Infinity, (p) => p[0] === v2.id);
    const r = await caixa.sincronizar([v1, v2, v3]);
    expect(r.status).toBe(503);
    expect(r.corpo.erro).toMatch(/reenvi/);
    expect(f.chamadas()).toBe(3); // 1 + 2 novas tentativas
    expect(logs.join('\n')).toMatch(/40001/);
    expect(await contarVendas(v1.id)).toBe(1); // a anterior ficou gravada
    expect(await contarVendas(v2.id)).toBe(0); // a que falhou não ficou pela metade
    expect(await operacao(v2.id)).toBeUndefined();

    falhas.limpar();
    const re = await caixa.sincronizar([v1, v2, v3]);
    expect(re.status).toBe(200);
    expect(re.corpo.resultados.map((x: any) => x.status)).toEqual(['JA_APLICADA', 'APLICADA', 'APLICADA']);
    expect(await contarVendas(v1.id)).toBe(1);
  });

  it('(a) queda de conexão (08006) antes de qualquer venda: 503, nunca 4xx', async () => {
    const caixa = novoCaixa();
    falharEm(/INSERT INTO dispositivo/, '08006', Infinity);
    const r = await caixa.sincronizar([caixa.venda()]);
    expect(r.status).toBe(503);
  });

  it('(b) erro de dados do PG (ano 0000 → 22008): a venda vira REJEITADA "erro ao gravar", com rastro; o lote continua', async () => {
    const caixa = novoCaixa();
    const boa1 = caixa.venda();
    const ruim = caixa.venda({ criadaEm: '0000-01-01T00:00:00Z' });
    const boa2 = caixa.venda();
    const r = await caixa.sincronizar([boa1, ruim, boa2]);
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.resultados.map((x: any) => x.status)).toEqual(['APLICADA', 'REJEITADA', 'APLICADA']);
    expect(r.corpo.resultados[1].motivo).toBe('erro ao gravar (código PG 22008)');
    const op = await operacao(ruim.id);
    expect(op).toMatchObject({ resultado: 'REJEITADA', motivo: 'erro ao gravar (código PG 22008)' });
    expect(op!.payload).toEqual(ruim);
    expect((await conflitosDe(ruim.id)).map((c) => c.tipo)).toContain('OPERACAO_REJEITADA');
    expect(logs.join('\n')).toMatch(/22008/);
    const re = await caixa.sincronizar([ruim]);
    expect(re.corpo.resultados[0]).toMatchObject({ status: 'REJEITADA', motivo: 'erro ao gravar (código PG 22008)' });
  });

  it('(b)(c) violação de chave estrangeira/check (23503/23514) no meio da gravação: REJEITADA, nunca 400/409 ao lote', async () => {
    const caixa = novoCaixa();
    const a = caixa.venda();
    const b = caixa.venda();
    let n = 0;
    falhas.antes = (sql) => {
      if (/INSERT INTO item_venda/.test(sql)) {
        n += 1;
        if (n === 1) throw erroPg('23503');
        if (n === 2) throw erroPg('23514');
      }
    };
    const r = await caixa.sincronizar([a, b]);
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.resultados.map((x: any) => x.motivo)).toEqual([
      'erro ao gravar (código PG 23503)',
      'erro ao gravar (código PG 23514)',
    ]);
    expect(await contarVendas(a.id)).toBe(0);
    expect((await operacao(b.id))!.payload).toEqual(b);
  });

  it('(d) versaoSchema maior que integer do banco: REJEITADA com rastro (antes estourava 22003 → 500)', async () => {
    const caixa = novoCaixa();
    const v = caixa.venda({ versaoSchema: 3_000_000_000 });
    const r = await caixa.sincronizar([v]);
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.resultados[0]).toMatchObject({ id: v.id, status: 'REJEITADA' });
    expect(r.corpo.resultados[0].motivo).toMatch(/versaoSchema/);
    expect(await operacao(v.id)).toMatchObject({ resultado: 'REJEITADA' });
  });

  it('(d) caractere NUL em texto: REJEITADA (não 500), payload guardado sem quebrar o jsonb', async () => {
    const caixa = novoCaixa();
    const v = caixa.venda({ observacao: 'troco\u0000 errado' });
    const r = await caixa.sincronizar([v]);
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.resultados[0]).toMatchObject({ id: v.id, status: 'REJEITADA' });
    expect(r.corpo.resultados[0].motivo).toMatch(/observacao/);
    const op = await operacao(v.id);
    expect(op!.payload.observacao).toBe('troco� errado');
  });

  it('erro transitório fora da sincronização também vira 503 (handler global)', async () => {
    falharEm(/FROM venda v/, '40001', Infinity);
    const r = await req(ctx.tokens.admin, 'GET', '/api/vendas?data=2026-11-04');
    expect(r.status).toBe(503);
  });
});

describe('2. corrida na rejeição', () => {
  it('outra sincronização grava a mesma rejeição antes: devolve a rejeição existente (não 409)', async () => {
    const caixa = novoCaixa();
    const v = caixa.venda({ itens: [{ produtoId: randomUUID(), quantidadeMilesimos: 1000, precoUnitarioCentavos: 1200 }] });
    let feito = false;
    falhas.antes = (sql, params) => {
      if (!feito && /INSERT INTO operacao_recebida/.test(sql) && /'REJEITADA'/.test(sql) && params[0] === v.id) {
        feito = true;
        // a "outra" sincronização confirma a mesma rejeição assim que esta transação terminar
        falhas.aposTransacao.push((real) => real.query(sql, params).then(() => undefined));
        throw erroPg('23505');
      }
    };
    const r = await caixa.sincronizar([v]);
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.resultados[0]).toMatchObject({ id: v.id, status: 'REJEITADA' });
    expect(r.corpo.resultados[0].motivo).toMatch(/produto/);
  });

  it('duas sincronizações simultâneas da mesma venda: uma venda só, estoque baixado uma vez', async () => {
    const caixa = novoCaixa();
    const v = caixa.venda();
    const antes = await saldo(morango.id);
    const [r1, r2] = await Promise.all([caixa.sincronizar([v]), caixa.sincronizar([v])]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    expect([r1.corpo.resultados[0].status, r2.corpo.resultados[0].status].sort()).toEqual(['APLICADA', 'JA_APLICADA']);
    expect(await contarVendas(v.id)).toBe(1);
    expect(await saldo(morango.id)).toBe(antes - 1000);
  });
});

describe('3/4. rastro de vendas rejeitadas', () => {
  it('estrutura inválida com id válido: grava operacao_recebida REJEITADA + conflito + payload; reenvio estável', async () => {
    const caixa = novoCaixa();
    const quebrada = { id: randomUUID(), sequencia: 7, criadaEm: instante(), itens: 'nada' };
    const r = await caixa.sincronizar([quebrada]);
    expect(r.corpo.resultados[0]).toMatchObject({ id: quebrada.id, status: 'REJEITADA' });
    const op = await operacao(quebrada.id);
    expect(op).toMatchObject({ resultado: 'REJEITADA' });
    expect(op!.payload).toEqual(quebrada);
    expect((await conflitosDe(quebrada.id)).map((c) => c.tipo)).toEqual(['OPERACAO_REJEITADA']);
    const re = await caixa.sincronizar([quebrada]);
    expect(re.corpo.resultados[0]).toMatchObject({ status: 'REJEITADA', motivo: r.corpo.resultados[0].motivo });
    expect(await conflitosDe(quebrada.id)).toHaveLength(1);
  });

  it('estrutura inválida sem id: conflito com hash do bruto e dispositivo, payload guardado, log; reenvio não duplica', async () => {
    const caixa = novoCaixa();
    const marca = randomUUID();
    const semId = { foo: marca, id: 'nao-e-uuid' };
    const r = await caixa.sincronizar([semId]);
    expect(r.corpo.resultados[0]).toMatchObject({ id: null, status: 'REJEITADA' });
    const achar = () =>
      ctx.banco.query<{ tipo: string; descricao: string; payload: any; hash_payload: string }>(
        `SELECT tipo, descricao, payload, hash_payload FROM conflito WHERE referencia_id IS NULL AND payload->>'foo' = $1`,
        [marca],
      );
    const c = await achar();
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ tipo: 'OPERACAO_REJEITADA', payload: semId });
    expect(c[0]!.hash_payload).toMatch(/^[0-9a-f]{64}$/);
    expect(c[0]!.descricao).toContain(caixa.dispositivoId);
    expect(c[0]!.descricao).toContain(c[0]!.hash_payload);
    expect(logs.join('\n')).toContain(c[0]!.hash_payload);
    await caixa.sincronizar([semId]);
    expect(await achar()).toHaveLength(1);
  });

  it('rejeição por regra guarda o payload original em operacao_recebida', async () => {
    const caixa = novoCaixa();
    const v = caixa.venda({ totalCentavos: 999, pagamentos: [{ forma: 'PIX', valorCentavos: 999 }] });
    const r = await caixa.sincronizar([v]);
    expect(r.corpo.resultados[0].status).toBe('REJEITADA');
    expect((await operacao(v.id))!.payload).toEqual(v);
  });
});

describe('5. mesmo id com conteúdo diferente', () => {
  it('reenvio idêntico (mesmo com chaves em outra ordem) continua JA_APLICADA', async () => {
    const caixa = novoCaixa();
    const v = caixa.venda();
    await caixa.sincronizar([v]);
    const invertida = Object.fromEntries(Object.entries(v).reverse());
    const r = await caixa.sincronizar([invertida]);
    expect(r.corpo.resultados[0]).toEqual({ id: v.id, status: 'JA_APLICADA', totalCentavos: 1200, conflitos: [] });
  });

  it('conteúdo diferente com original APLICADA: JA_APLICADA (vale a original) + PAYLOAD_DIVERGENTE com os dois hashes e o payload novo', async () => {
    const caixa = novoCaixa();
    const v = caixa.venda();
    await caixa.sincronizar([v]);
    const outra = {
      ...v,
      itens: [{ produtoId: morango.id, quantidadeMilesimos: 2000, precoUnitarioCentavos: 1200 }],
      pagamentos: [{ forma: 'PIX', valorCentavos: 2400 }],
      totalCentavos: 2400,
    };
    const r = await caixa.sincronizar([outra]);
    expect(r.corpo.resultados[0]).toMatchObject({ id: v.id, status: 'JA_APLICADA', totalCentavos: 1200 });
    expect(r.corpo.resultados[0].conflitos.map((c: any) => c.tipo)).toEqual(['PAYLOAD_DIVERGENTE']);
    const original = await operacao(v.id);
    expect(original!.resultado).toBe('APLICADA'); // a original continua valendo
    const c = (await conflitosDe(v.id)).filter((x) => x.tipo === 'PAYLOAD_DIVERGENTE');
    expect(c).toHaveLength(1);
    expect(c[0]!.payload).toEqual(outra);
    expect(c[0]!.descricao).toContain(original!.hash_payload);
    expect(c[0]!.descricao).toContain(c[0]!.hash_payload!);
    expect(c[0]!.hash_payload).not.toBe(original!.hash_payload);
    const d = await req(ctx.tokens.admin, 'GET', `/api/vendas/${v.id}`);
    expect(d.corpo.totalCentavos).toBe(1200);
    // reenviar a divergente de novo não empilha conflitos
    await caixa.sincronizar([outra]);
    expect((await conflitosDe(v.id)).filter((x) => x.tipo === 'PAYLOAD_DIVERGENTE')).toHaveLength(1);
  });

  it('mesmo id e mesmo conteúdo vindo de OUTRO caixa também é divergente', async () => {
    const caixa = novoCaixa();
    const v = caixa.venda();
    await caixa.sincronizar([v]);
    const r = await caixa.sincronizar([v], ctx.tokens.operador, randomUUID());
    expect(r.corpo.resultados[0]).toMatchObject({ status: 'JA_APLICADA' });
    expect(r.corpo.resultados[0].conflitos.map((c: any) => c.tipo)).toEqual(['PAYLOAD_DIVERGENTE']);
  });

  it('conteúdo diferente com original REJEITADA: continua REJEITADA "id repetido com conteúdo diferente"', async () => {
    const caixa = novoCaixa();
    const v = caixa.venda({ totalCentavos: 999, pagamentos: [{ forma: 'PIX', valorCentavos: 999 }] });
    expect((await caixa.sincronizar([v])).corpo.resultados[0].status).toBe('REJEITADA');
    const r = await caixa.sincronizar([{ ...v, observacao: 'outra' }]);
    expect(r.corpo.resultados[0]).toMatchObject({ status: 'REJEITADA', motivo: 'id repetido com conteúdo diferente' });
    expect(r.corpo.resultados[0].conflitos.map((c: any) => c.tipo)).toEqual(['PAYLOAD_DIVERGENTE']);
  });
});

describe('6. autoria e desconto por quem vendeu (usuarioId)', () => {
  const comDesconto = (caixa: ReturnType<typeof novoCaixa>, over: Record<string, unknown> = {}) =>
    caixa.venda({ descontoCentavos: 200, totalCentavos: 1000, pagamentos: [{ forma: 'DINHEIRO', valorCentavos: 1000 }], ...over });

  it('sem usuarioId: desconto sem permissão de quem sincroniza é APLICADA com conflito DESCONTO_SEM_PERMISSAO', async () => {
    const caixa = novoCaixa();
    const r = await caixa.sincronizar([comDesconto(caixa)]);
    expect(r.corpo.resultados[0]).toMatchObject({ status: 'APLICADA', totalCentavos: 1000 });
    expect(r.corpo.resultados[0].conflitos.map((c: any) => c.tipo)).toEqual(['DESCONTO_SEM_PERMISSAO']);
  });

  it('usuarioId de ADMIN sincronizado pelo operador: venda atribuída à admin, desconto sem conflito', async () => {
    const caixa = novoCaixa();
    const v = comDesconto(caixa, { usuarioId: ids.admin });
    const r = await caixa.sincronizar([v]);
    expect(r.corpo.resultados[0]).toMatchObject({ status: 'APLICADA', conflitos: [] });
    const d = await req(ctx.tokens.admin, 'GET', `/api/vendas/${v.id}`);
    expect(d.corpo).toMatchObject({ usuarioId: ids.admin, usuarioNome: 'Ketlyn' });
    const movs = await ctx.banco.query<{ usuario_id: string }>('SELECT usuario_id FROM movimentacao_estoque WHERE operacao_id = $1', [v.id]);
    expect(movs.map((m) => m.usuario_id)).toEqual([ids.admin]);
  });

  it('usuarioId de OPERADOR sincronizado pela admin: conflito DESCONTO_SEM_PERMISSAO e venda atribuída ao operador', async () => {
    const caixa = novoCaixa();
    const v = comDesconto(caixa, { usuarioId: ids.operador });
    const r = await caixa.sincronizar([v], ctx.tokens.admin);
    expect(r.corpo.resultados[0].conflitos.map((c: any) => c.tipo)).toEqual(['DESCONTO_SEM_PERMISSAO']);
    expect((await req(ctx.tokens.admin, 'GET', `/api/vendas/${v.id}`)).corpo.usuarioNome).toBe('Funcionário');
  });

  it('usuarioId desativado depois da venda é aceito; inexistente é REJEITADA', async () => {
    const caixa = novoCaixa();
    const exId = await criarUsuario(ctx.banco, { nome: 'Ex-funcionário', login: `ex${Date.now()}`, senha: 'senha-de-teste-123', perfil: 'OPERADOR' });
    await ctx.banco.query('UPDATE usuario SET ativo = false WHERE id = $1', [exId]);
    const ok = caixa.venda({ usuarioId: exId });
    const fantasma = caixa.venda({ usuarioId: randomUUID() });
    const r = await caixa.sincronizar([ok, fantasma]);
    expect(r.corpo.resultados[0]).toMatchObject({ status: 'APLICADA' });
    expect(r.corpo.resultados[1]).toMatchObject({ status: 'REJEITADA' });
    expect(r.corpo.resultados[1].motivo).toMatch(/usuário/);
  });
});

describe('7. cancelamento com estorno parcial anterior', () => {
  it('estorna só o que falta do débito do fiado', async () => {
    const caixa = novoCaixa();
    const cli = await req(ctx.tokens.admin, 'POST', '/api/clientes', { nome: `Mercadinho ${randomUUID()}`, tipo: 'ATACADO' });
    const v = caixa.venda({ clienteId: cli.corpo.id, pagamentos: [{ forma: 'FIADO', valorCentavos: 1200 }] });
    expect((await caixa.sincronizar([v])).corpo.resultados[0].status).toBe('APLICADA');
    const [debito] = await ctx.banco.query<{ id: string }>("SELECT id FROM lancamento_fiado WHERE venda_id = $1 AND tipo = 'DEBITO'", [v.id]);
    const parcial = await req(ctx.tokens.admin, 'POST', `/api/clientes/${cli.corpo.id}/lancamentos`, {
      tipo: 'ESTORNO_DEBITO',
      valorCentavos: 500,
      estornaId: debito!.id,
    });
    expect(parcial.status, JSON.stringify(parcial.corpo)).toBe(201);
    const c = await req(ctx.tokens.admin, 'POST', `/api/vendas/${v.id}/cancelar`, { motivo: 'devolveu tudo' });
    expect(c.status, JSON.stringify(c.corpo)).toBe(200);
    const estornos = await ctx.banco.query<{ valor_centavos: unknown }>(
      'SELECT valor_centavos FROM lancamento_fiado WHERE estorna_id = $1 ORDER BY valor_centavos',
      [debito!.id],
    );
    expect(estornos.map((e) => Number(e.valor_centavos))).toEqual([500, 700]);
    const saldoCliente = await ctx.banco.query<{ s: unknown }>(
      `SELECT sum(CASE WHEN tipo IN ('PAGAMENTO','ESTORNO_DEBITO') THEN -valor_centavos ELSE valor_centavos END) AS s
         FROM lancamento_fiado WHERE cliente_id = $1`,
      [cli.corpo.id],
    );
    expect(Number(saldoCliente[0]!.s)).toBe(0);
  });
});

describe('8. data da venda no futuro (relógio do caixa adiantado)', () => {
  it('grava a venda, o estoque e o fiado com a hora do servidor; a data do caixa fica no conflito (injecao-03-futuro)', async () => {
    const caixa = novoCaixa();
    const cli = await req(ctx.tokens.admin, 'POST', '/api/clientes', { nome: `Quitanda ${randomUUID()}`, tipo: 'ATACADO' });
    const futuro = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const v = caixa.venda({ criadaEm: futuro, clienteId: cli.corpo.id, pagamentos: [{ forma: 'FIADO', valorCentavos: 1200 }] });
    const r = await caixa.sincronizar([v]);
    const relogio = r.corpo.resultados[0].conflitos.find((c: any) => c.tipo === 'RELOGIO_DIVERGENTE');
    expect(relogio?.descricao).toContain(futuro);
    const limite = Date.now() + 60_000;
    const [venda] = await ctx.banco.query<{ criada_em: Date }>('SELECT criada_em FROM venda WHERE id = $1', [v.id]);
    expect(new Date(venda!.criada_em).getTime()).toBeLessThan(limite);
    const [mov] = await ctx.banco.query<{ ocorrido_em: Date }>('SELECT ocorrido_em FROM movimentacao_estoque WHERE operacao_id = $1', [v.id]);
    expect(new Date(mov!.ocorrido_em).getTime()).toBeLessThan(limite);
    const [lanc] = await ctx.banco.query<{ ocorrido_em: Date }>('SELECT ocorrido_em FROM lancamento_fiado WHERE venda_id = $1', [v.id]);
    expect(new Date(lanc!.ocorrido_em).getTime()).toBeLessThan(limite);
  });
});

describe('9. ordem das movimentações de estoque (evita deadlock)', () => {
  it('baixa o estoque em ordem de produto_id, qualquer que seja a ordem dos itens', async () => {
    const caixa = novoCaixa();
    const [menor, maior] = [morango.id, laranja.id].sort();
    const precos: Record<string, number> = { [morango.id]: 1200, [laranja.id]: 799 };
    const v = caixa.venda({
      itens: [
        { produtoId: maior, quantidadeMilesimos: 1000, precoUnitarioCentavos: precos[maior!] },
        { produtoId: menor, quantidadeMilesimos: 1000, precoUnitarioCentavos: precos[menor!] },
      ],
      totalCentavos: 1999,
      pagamentos: [{ forma: 'DINHEIRO', valorCentavos: 1999 }],
    });
    const r = await caixa.sincronizar([v]);
    expect(r.corpo.resultados[0].status).toBe('APLICADA');
    const ordem = falhas.registro.filter((c) => /INSERT INTO saldo_estoque/.test(c.sql)).map((c) => c.params[0]);
    expect(ordem).toEqual([menor, maior]);
    const d = await req(ctx.tokens.admin, 'GET', `/api/vendas/${v.id}`);
    expect(d.corpo.itens.map((i: any) => i.produtoId)).toEqual([maior, menor]); // itens mantêm a ordem do cupom
  });
});

describe('10. sequência regressiva ou repetida', () => {
  it('id novo com sequência <= última recebida: APLICADA com conflito SEQUENCIA_REGRESSIVA', async () => {
    const caixa = novoCaixa();
    const a = caixa.venda({ sequencia: 5 });
    const repetida = caixa.venda({ sequencia: 5 });
    const menor = caixa.venda({ sequencia: 3 });
    const r = await caixa.sincronizar([a, repetida, menor]);
    expect(r.corpo.resultados.map((x: any) => x.status)).toEqual(['APLICADA', 'APLICADA', 'APLICADA']);
    expect(r.corpo.resultados[1].conflitos.map((c: any) => c.tipo)).toEqual(['SEQUENCIA_REGRESSIVA']);
    expect(r.corpo.resultados[2].conflitos.map((c: any) => c.tipo)).toEqual(['SEQUENCIA_REGRESSIVA']);
  });
});

describe('12. baixos', () => {
  it('unidade inválida no cadastro: venda omitida da resposta (o caixa reenvia), lote 200, sem rejeição permanente', async () => {
    const caixa = novoCaixa();
    const v = caixa.venda();
    falhas.depois = (sql, _p, linhas) =>
      /FROM produto WHERE id = ANY/.test(sql) ? (linhas as any[]).map((l) => ({ ...l, unidade: 'CAIXOTE' })) : linhas;
    const r = await caixa.sincronizar([v]);
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.resultados).toEqual([]);
    expect(await operacao(v.id)).toBeUndefined();
    expect(logs.join('\n')).toContain(v.id);
    expect(logs.join('\n')).toContain(caixa.dispositivoId);
    falhas.limpar();
    expect((await caixa.sincronizar([v])).corpo.resultados[0].status).toBe('APLICADA');
  });

  it('operação APLICADA sem a venda gravada: omitida da resposta (nunca JA_APLICADA com total 0), lote 200', async () => {
    const caixa = novoCaixa();
    await caixa.sincronizar([caixa.venda()]); // registra o dispositivo
    const v = caixa.venda();
    await ctx.banco.query(
      `INSERT INTO operacao_recebida (id, dispositivo_id, sequencia, tipo, versao_schema, ocorrido_em, resultado, hash_payload)
       VALUES ($1, $2, $3, 'VENDA_CONCLUIDA', 1, now(), 'APLICADA', 'x')`,
      [v.id, caixa.dispositivoId, v.sequencia],
    );
    const r = await caixa.sincronizar([v]);
    expect(r.status).toBe(200);
    expect(r.corpo.resultados).toEqual([]);
  });

  it('lista do dia: limites do dia no fuso da loja (00:00 entra; 00:00 do dia seguinte não)', async () => {
    const caixa = novoCaixa();
    const dia = '2026-10-20';
    const inicio = caixa.venda({ criadaEm: `${dia}T00:00:00-03:00` });
    const fim = caixa.venda({ criadaEm: `${dia}T23:59:59-03:00` });
    const seguinte = caixa.venda({ criadaEm: '2026-10-21T00:00:00-03:00' });
    const anterior = caixa.venda({ criadaEm: `${dia}T02:59:59Z` }); // 23:59:59 do dia 19 na loja
    await caixa.sincronizar([inicio, fim, seguinte, anterior]);
    const r = await req(ctx.tokens.admin, 'GET', `/api/vendas?data=${dia}`);
    expect(r.corpo.vendas.map((x: any) => x.id)).toEqual([inicio.id, fim.id]);
  });
});

describe('11. erro não classificado numa venda não derruba o lote', () => {
  it('Error comum e código PG desconhecido (42P01): só a venda com erro fica sem resposta; as outras seguem', async () => {
    const caixa = novoCaixa();
    const boa1 = caixa.venda();
    const bug = caixa.venda();
    const sqlRuim = caixa.venda();
    const boa2 = caixa.venda();
    falhas.antes = (sql, params) => {
      if (/INSERT INTO venda /.test(sql) && params[0] === bug.id) throw new Error('bug qualquer');
      if (/INSERT INTO venda /.test(sql) && params[0] === sqlRuim.id) throw erroPg('42P01');
    };
    const r = await caixa.sincronizar([boa1, bug, sqlRuim, boa2]);
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.resultados.map((x: any) => [x.id, x.status])).toEqual([
      [boa1.id, 'APLICADA'],
      [boa2.id, 'APLICADA'],
    ]);
    expect(await operacao(bug.id)).toBeUndefined();
    expect(await operacao(sqlRuim.id)).toBeUndefined();
    const log = logs.join('\n');
    expect(log).toContain(bug.id);
    expect(log).toContain(sqlRuim.id);
    expect(log).toContain('bug qualquer');
    falhas.limpar();
    const re = await caixa.sincronizar([bug, sqlRuim]);
    expect(re.corpo.resultados.map((x: any) => x.status)).toEqual(['APLICADA', 'APLICADA']);
  });

  it('rejeição que colide (23505) sem operação gravada: não vira 409 ao lote (omitida; o caixa reenvia)', async () => {
    const caixa = novoCaixa();
    const ruim = caixa.venda({ totalCentavos: 999, pagamentos: [{ forma: 'PIX', valorCentavos: 999 }] });
    const boa = caixa.venda();
    falharEm(/INSERT INTO operacao_recebida/, '23505', Infinity, (p) => p[0] === ruim.id);
    const r = await caixa.sincronizar([ruim, boa]);
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.resultados.map((x: any) => [x.id, x.status])).toEqual([[boa.id, 'APLICADA']]);
  });

  it('erro transitório persistente continua abortando o lote com 503', async () => {
    const caixa = novoCaixa();
    falharEm(/INSERT INTO venda /, '57P03', Infinity);
    const r = await caixa.sincronizar([caixa.venda()]);
    expect(r.status).toBe(503);
  });
});

describe('13. falha no COMMIT (resultado incerto)', () => {
  const caiu = () => new Error('Connection terminated unexpectedly');

  it('lançamento no fiado: 503 SEM retry-after e mensagem para conferir o extrato antes de lançar de novo', async () => {
    const cli = await req(ctx.tokens.admin, 'POST', '/api/clientes', { nome: `Feira ${randomUUID()}`, tipo: 'ATACADO' });
    falhas.falharCommit = { erro: caiu(), vezes: 1 };
    const r = await req(ctx.tokens.admin, 'POST', `/api/clientes/${cli.corpo.id}/lancamentos`, { tipo: 'PAGAMENTO', valorCentavos: 5000 });
    expect(r.status).toBe(503);
    expect(r.headers['retry-after']).toBeUndefined();
    expect(r.corpo).toMatchObject({ resultadoIncerto: true });
    expect(r.corpo.erro).toMatch(/Não deu para confirmar se foi gravado/);
    expect(r.corpo.erro).toMatch(/[Cc]onfira/);
    expect(logs.join('\n')).toMatch(/COMMIT/);
  });

  it('compra e ajuste de estoque: mesma resposta de resultado incerto', async () => {
    falhas.falharCommit = { erro: caiu(), vezes: 2 };
    const c = await req(ctx.tokens.admin, 'POST', '/api/compras', { itens: [{ produtoId: morango.id, quantidadeMilesimos: 1000 }] });
    expect(c.status).toBe(503);
    expect(c.corpo.resultadoIncerto).toBe(true);
    expect(c.headers['retry-after']).toBeUndefined();
    const a = await req(ctx.tokens.admin, 'POST', '/api/estoque/ajustes', {
      produtoId: morango.id,
      tipo: 'PERDA',
      deltaMilesimos: -1000,
      motivo: 'estragou',
    });
    expect(a.status).toBe(503);
    expect(a.corpo.resultadoIncerto).toBe(true);
  });

  it('sincronização de vendas (idempotente) continua re-tentando e, persistindo, responde 503 "reenvie"', async () => {
    const caixa = novoCaixa();
    const v = caixa.venda();
    falhas.falharCommit = { erro: caiu(), vezes: 1 };
    const r = await caixa.sincronizar([v]);
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.resultados[0]).toMatchObject({ id: v.id, status: 'APLICADA' });
    falhas.falharCommit = { erro: caiu(), vezes: Infinity };
    const p = await caixa.sincronizar([caixa.venda()]);
    expect(p.status).toBe(503);
    expect(p.headers['retry-after']).toBe('5');
    expect(p.corpo.erro).toMatch(/reenvi/);
  });
});

describe('14. logs do handler global', () => {
  it('23505/23503 mapeados para 409/400 são logados como aviso (warn)', async () => {
    falharEm(/INSERT INTO fornecedor/, '23505', 1);
    const dup = await req(ctx.tokens.admin, 'POST', '/api/fornecedores', { nome: 'Ceasa' });
    expect(dup.status).toBe(409);
    expect(logs.some((l) => JSON.parse(l).level === 40 && /23505/.test(l))).toBe(true);
    logs.length = 0;
    falharEm(/INSERT INTO fornecedor/, '23503', 1);
    const fk = await req(ctx.tokens.admin, 'POST', '/api/fornecedores', { nome: 'Ceasa 2' });
    expect(fk.status).toBe(400);
    expect(logs.some((l) => JSON.parse(l).level === 40 && /23503/.test(l))).toBe(true);
  });

  it('produto com unidade corrompida no ajuste de estoque: 500 genérico e logado como erro', async () => {
    falhas.depois = (sql, _p, linhas) =>
      /SELECT unidade, nome FROM produto/.test(sql) ? (linhas as any[]).map((l) => ({ ...l, unidade: 'CAIXOTE' })) : linhas;
    const r = await req(ctx.tokens.admin, 'POST', '/api/estoque/ajustes', {
      produtoId: morango.id,
      tipo: 'PERDA',
      deltaMilesimos: -1000,
      motivo: 'estragou',
    });
    expect(r.status).toBe(500);
    expect(r.corpo.erro).toBe('erro interno');
    expect(logs.some((l) => JSON.parse(l).level === 50 && /CAIXOTE/.test(l))).toBe(true);
  });
});

describe('15. cancelamento trava o estoque na mesma ordem da sincronização (evita deadlock)', () => {
  it('movimenta saldo_estoque em ordem de produto_id, qualquer que seja a ordem dos itens', async () => {
    const caixa = novoCaixa();
    const [menor, maior] = [morango.id, laranja.id].sort();
    const precos: Record<string, number> = { [morango.id]: 1200, [laranja.id]: 799 };
    const v = caixa.venda({
      itens: [
        { produtoId: maior, quantidadeMilesimos: 1000, precoUnitarioCentavos: precos[maior!] },
        { produtoId: menor, quantidadeMilesimos: 1000, precoUnitarioCentavos: precos[menor!] },
      ],
      totalCentavos: 1999,
      pagamentos: [{ forma: 'DINHEIRO', valorCentavos: 1999 }],
    });
    expect((await caixa.sincronizar([v])).corpo.resultados[0].status).toBe('APLICADA');
    falhas.registro = [];
    const c = await req(ctx.tokens.admin, 'POST', `/api/vendas/${v.id}/cancelar`, { motivo: 'cliente desistiu' });
    expect(c.status, JSON.stringify(c.corpo)).toBe(200);
    const ordem = falhas.registro.filter((x) => /INSERT INTO saldo_estoque/.test(x.sql)).map((x) => x.params[0]);
    expect(ordem).toEqual([menor, maior]);
  });
});

describe('16. vendedor sem permissão de vender (usuarioId de perfil CONSULTA)', () => {
  it('APLICADA (a venda é um fato) com conflito AUTORIA_INVALIDA', async () => {
    const caixa = novoCaixa();
    const [consulta] = await ctx.banco.query<{ id: string }>("SELECT id FROM usuario WHERE login = 'juridico'");
    const v = caixa.venda({ usuarioId: consulta!.id });
    const r = await caixa.sincronizar([v]);
    expect(r.corpo.resultados[0]).toMatchObject({ id: v.id, status: 'APLICADA' });
    expect(r.corpo.resultados[0].conflitos.map((c: any) => c.tipo)).toEqual(['AUTORIA_INVALIDA']);
    expect((await conflitosDe(v.id)).map((c) => c.tipo)).toEqual(['AUTORIA_INVALIDA']);
  });
});
