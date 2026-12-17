import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comToken, novoContexto, type Contexto } from './ajuda.ts';

/** "Avise-me quando chegar" (IF-02): rota pública do site + lista/aviso na retaguarda. */

let ctx: Contexto;
const ids = { morango: '', banana: '', fora: '' };

async function admin(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) {
  const r = await ctx.app.inject({ method, url, headers: comToken(ctx.tokens.admin), ...(payload === undefined ? {} : { payload: payload as object }) });
  if (r.statusCode >= 300) throw new Error(`${method} ${url} → ${r.statusCode}: ${r.body}`);
  return r.json() as any;
}

let ipSeq = 0;
function pedir(corpo: unknown, ip = `10.0.0.${++ipSeq}`) {
  return ctx.app.inject({ method: 'POST', url: '/api/loja/avise-me', payload: corpo as object, remoteAddress: ip });
}

function lista(token = ctx.tokens.admin) {
  return ctx.app.inject({ method: 'GET', url: '/api/avise-me', headers: comToken(token) });
}

beforeAll(async () => {
  ctx = await novoContexto();
  ids.morango = (await admin('POST', '/api/produtos', { codigoCurto: 1, nome: 'Morango', unidade: 'BANDEJA', precoCentavos: 900, vendidoOnline: true })).id;
  ids.banana = (await admin('POST', '/api/produtos', { codigoCurto: 2, nome: 'Banana prata', unidade: 'KG', precoCentavos: 699, vendidoOnline: true })).id;
  await admin('POST', '/api/compras', { itens: [{ produtoId: ids.banana, quantidadeMilesimos: 10_000, custoUnitarioCentavos: 300 }] });
  ids.fora = (await admin('POST', '/api/produtos', { codigoCurto: 3, nome: 'Caixa de tomate', unidade: 'CAIXA', precoCentavos: 9000 })).id;
});
afterAll(async () => {
  await ctx.fechar();
});

const valido = () => ({ produtoId: ids.morango, nome: 'Ana Souza', whatsapp: '(11) 98888-7777', aceite: true });

describe('POST /api/loja/avise-me (pública)', () => {
  it('registra sem login (201) e com CORS liberado para o site', async () => {
    const r = await pedir(valido());
    expect(r.statusCode, r.body).toBe(201);
    expect(r.headers['access-control-allow-origin']).toBe('*');
    expect(r.json()).toEqual({ registrado: true });
    const [l] = await ctx.banco.query<any>('SELECT nome, whatsapp, aceite_em FROM aviso_chegada');
    expect(l.nome).toBe('Ana Souza');
    expect(l.whatsapp).toBe('11988887777');
    expect(l.aceite_em).toBeTruthy();
  });

  it('preflight OPTIONS responde 204 com os métodos', async () => {
    const r = await ctx.app.inject({ method: 'OPTIONS', url: '/api/loja/avise-me' });
    expect(r.statusCode).toBe(204);
    expect(String(r.headers['access-control-allow-methods'])).toContain('POST');
  });

  it('o mesmo produto + telefone não duplica (201, MESMA resposta: não revela quem já pediu — loja-03)', async () => {
    const r = await pedir({ ...valido(), nome: 'Ana', whatsapp: '+55 11 98888 7777' });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toEqual({ registrado: true });
    const [n] = await ctx.banco.query<any>('SELECT count(*)::int AS n FROM aviso_chegada');
    expect(n.n).toBe(1);
  });

  it.each([
    ['sem aceite LGPD', { aceite: false }],
    ['telefone inválido', { whatsapp: '(11) 1234' }],
    ['nome vazio', { nome: '  ' }],
    ['nome com link', { nome: 'veja www.golpe.com' }],
  ])('recusa %s (400)', async (_n, troca) => {
    const r = await pedir({ ...valido(), ...troca });
    expect(r.statusCode).toBe(400);
  });

  it('produto que não existe ou não está no site: 404; disponível: 409', async () => {
    expect((await pedir({ ...valido(), produtoId: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(404);
    expect((await pedir({ ...valido(), produtoId: 'nao-e-uuid' })).statusCode).toBe(404);
    expect((await pedir({ ...valido(), produtoId: ids.fora })).statusCode).toBe(404);
    const r = await pedir({ ...valido(), produtoId: ids.banana });
    expect(r.statusCode).toBe(409);
  });

  it('corpo grande demais é recusado (413)', async () => {
    const r = await pedir({ ...valido(), nome: 'a'.repeat(5000) });
    expect(r.statusCode).toBe(413);
  });

  it('freio por endereço: muitos pedidos do mesmo IP em 1 h → 429', async () => {
    const ip = '192.168.50.1';
    const codigos: number[] = [];
    for (let i = 0; i < 12; i++) {
      const r = await pedir({ ...valido(), whatsapp: `(21) 9${String(8000_0000 + i)}` }, ip);
      codigos.push(r.statusCode);
    }
    expect(codigos.slice(0, 10).every((c) => c === 201)).toBe(true);
    expect(codigos.slice(10)).toEqual([429, 429]);
    // Outro endereço segue livre.
    expect((await pedir({ ...valido(), whatsapp: '(21) 97777-0000' }, '192.168.50.2')).statusCode).toBe(201);
  });
});

describe('retaguarda: /api/avise-me', () => {
  it('exige login e pedido.gerenciar (CONSULTA não vê)', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: '/api/avise-me' })).statusCode).toBe(401);
    expect((await lista(ctx.tokens.consulta)).statusCode).toBe(403);
    expect((await lista(ctx.tokens.operador)).statusCode).toBe(200);
  });

  it('lista interessados por produto; ainda esgotado = voltou false', async () => {
    const r = await lista();
    const corpo = r.json() as any;
    const m = corpo.produtos.find((p: any) => p.produtoId === ids.morango);
    expect(m.nome).toBe('Morango');
    expect(m.voltou).toBe(false);
    expect(m.interessados.length).toBe(12);
    expect(m.interessados[0]).toMatchObject({ nome: 'Ana Souza', whatsapp: '11988887777' });
  });

  it('quando o produto volta ao estoque, aparece primeiro com voltou = true', async () => {
    await admin('POST', '/api/compras', { itens: [{ produtoId: ids.morango, quantidadeMilesimos: 5_000, custoUnitarioCentavos: 500 }] });
    const corpo = (await lista()).json() as any;
    expect(corpo.produtos[0].produtoId).toBe(ids.morango);
    expect(corpo.produtos[0].voltou).toBe(true);
    expect(corpo.voltaram).toBe(1);
  });

  it('marcar avisado tira da lista (idempotente) e grava quem avisou', async () => {
    const corpo = (await lista()).json() as any;
    const ana = corpo.produtos[0].interessados[0];
    const r = await ctx.app.inject({ method: 'POST', url: `/api/avise-me/${ana.id}/avisado`, headers: comToken(ctx.tokens.operador) });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().avisadoEm).toBeTruthy();
    // Marcar de novo: mesma resposta, mesmo horário.
    const r2 = await ctx.app.inject({ method: 'POST', url: `/api/avise-me/${ana.id}/avisado`, headers: comToken(ctx.tokens.operador) });
    expect(r2.statusCode).toBe(200);
    expect(r2.json().avisadoEm).toBe(r.json().avisadoEm);
    const depois = (await lista()).json() as any;
    expect(depois.produtos[0].interessados.some((i: any) => i.id === ana.id)).toBe(false);
    const [l] = await ctx.banco.query<any>('SELECT avisado_por FROM aviso_chegada WHERE id = $1', [ana.id]);
    expect(l.avisado_por).toBeTruthy();
  });

  it('descartar (pedido falso) também tira da lista sem apagar o registro', async () => {
    const corpo = (await lista()).json() as any;
    const alvo = corpo.produtos[0].interessados[0];
    const r = await ctx.app.inject({ method: 'POST', url: `/api/avise-me/${alvo.id}/descartar`, headers: comToken(ctx.tokens.admin) });
    expect(r.statusCode).toBe(200);
    const [l] = await ctx.banco.query<any>('SELECT descartado_em FROM aviso_chegada WHERE id = $1', [alvo.id]);
    expect(l.descartado_em).toBeTruthy();
    // Já descartado não pode virar avisado.
    const r2 = await ctx.app.inject({ method: 'POST', url: `/api/avise-me/${alvo.id}/avisado`, headers: comToken(ctx.tokens.admin) });
    expect(r2.statusCode).toBe(409);
  });

  it('id desconhecido = 404', async () => {
    const r = await ctx.app.inject({ method: 'POST', url: '/api/avise-me/00000000-0000-4000-8000-000000000000/avisado', headers: comToken(ctx.tokens.admin) });
    expect(r.statusCode).toBe(404);
  });
});
