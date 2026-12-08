import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Banco } from '../../../apps/api/src/banco.ts';
import {
  criarProcessador,
  exportarDados,
  fetchInterno,
  importarDados,
  prepararBanco,
  versaoGravada,
  zerarBanco,
  LOGINS_DEMO,
  VERSAO_DEMO,
  type Processador,
} from '../src/nucleo.ts';

const PASTA = new URL('../../../apps/api/migracoes/', import.meta.url);
const migracoes = readdirSync(PASTA)
  .filter((f) => f.endsWith('.sql'))
  .map((nome) => ({ nome, sql: readFileSync(new URL(nome, PASTA), 'utf8') }));

async function bancoMemoria(): Promise<Banco> {
  const db = new PGlite();
  await db.waitReady;
  return {
    query: async (sql, params = []) => (await db.query(sql, params)).rows as never,
    transacao: (fn) => db.transaction((tx) => fn({ query: async (sql, params = []) => (await tx.query(sql, params)).rows as never })),
    fechar: () => db.close(),
  };
}

describe('API real no navegador (Fastify de bolso + shims)', () => {
  let banco: Banco;
  let api: typeof fetch;
  let proc: Processador;
  const etapas: string[] = [];
  const fotos: string[] = [];

  beforeAll(async () => {
    banco = await bancoMemoria();
    const semeou = await prepararBanco(banco, {
      migracoes,
      aoProgresso: (e) => etapas.push(e),
      semearFotos: async (_api, token) => void fotos.push(token),
    });
    expect(semeou).toBe(true);
    proc = await criarProcessador(banco);
    api = fetchInterno(proc);
  });

  const URL_API = 'http://demo.interna';
  async function entrar(login: string) {
    const r = await api(`${URL_API}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ login, senha: 'demo-1234' }),
    });
    expect(r.status).toBe(200);
    return ((await r.json()) as { token: string }).token;
  }

  it('semeia a demonstração inteira, avisando as etapas', async () => {
    expect(etapas[0]).toBe('Criando o banco de dados');
    expect(etapas).toContain('Vendas do caixa (45 dias)');
    expect(fotos).toHaveLength(1);
    const [p] = await banco.query<{ n: unknown }>('SELECT count(*) AS n FROM produto');
    expect(Number(p!.n)).toBeGreaterThanOrEqual(30);
  });

  it('os três logins da demonstração entram (scrypt do shim confere o hash)', async () => {
    for (const l of LOGINS_DEMO) expect(await entrar(l.login)).toMatch(/^[\w-]{40,}$/);
  });

  it('senha errada = 401 com a mensagem da API', async () => {
    const r = await api(`${URL_API}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ login: 'ketlyn', senha: 'errada' }),
    });
    expect(r.status).toBe(401);
    expect(((await r.json()) as { erro: string }).erro).toMatch(/senha/);
  });

  it('rota interna sem login = 401; com login de consulta = 403 ao alterar', async () => {
    expect((await api(`${URL_API}/api/produtos`)).status).toBe(401);
    const joana = await entrar('joana');
    const r = await api(`${URL_API}/api/clientes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${joana}` },
      body: JSON.stringify({ nome: 'Teste', tipo: 'ATACADO' }),
    });
    expect(r.status).toBe(403);
  });

  it('JSON vazio e dados inválidos respondem como o Fastify (400)', async () => {
    const t = await entrar('ketlyn');
    const vazio = await api(`${URL_API}/api/clientes`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` } });
    expect(vazio.status).toBe(400);
    const invalido = await api(`${URL_API}/api/clientes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` },
      body: '{}',
    });
    expect(invalido.status).toBe(400);
    expect(((await invalido.json()) as { erro: string }).erro).toBe('dados inválidos');
  });

  it('catálogo público do site, com CORS do plugin da loja (hook onSend encapsulado)', async () => {
    const r = await api(`${URL_API}/api/loja/catalogo`);
    expect(r.status).toBe(200);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    const c = (await r.json()) as { produtos: unknown[] };
    expect(c.produtos.length).toBeGreaterThan(10);
    const t = await entrar('ketlyn');
    const interna = await api(`${URL_API}/api/produtos`, { headers: { authorization: `Bearer ${t}` } });
    expect(interna.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('foto: envio binário (parser só do plugin) e leitura pública com os bytes', async () => {
    const t = await entrar('ketlyn');
    const produtos = (await (await api(`${URL_API}/api/produtos`, { headers: { authorization: `Bearer ${t}` } })).json()) as { id: string }[];
    // PNG 1×1 válido
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    const r = await api(`${URL_API}/api/produtos/${produtos[0]!.id}/foto`, {
      method: 'POST',
      headers: { 'content-type': 'image/png', authorization: `Bearer ${t}` },
      body: png,
    });
    expect(r.status).toBe(200);
    const { fotoUrl } = (await r.json()) as { fotoUrl: string };
    const foto = await api(`${URL_API}${fotoUrl}`);
    expect(foto.status).toBe(200);
    expect(foto.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await foto.arrayBuffer())).toEqual(png);
  });

  it('pedido do site + pagamento simulado baixa o estoque que o sistema enxerga', async () => {
    const cat = (await (await api(`${URL_API}/api/loja/catalogo`)).json()) as {
      produtos: { id: string; situacao: string; fracionavel: boolean }[];
    };
    const p = cat.produtos.find((x) => x.situacao === 'DISPONIVEL' && !x.fracionavel)!;
    const r = await api(`${URL_API}/api/loja/pedidos`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        idempotencia: crypto.randomUUID(),
        cliente: { nome: 'Teste Demo', telefone: '11999998888' },
        entrega: { tipo: 'RETIRADA' },
        pagamento: 'PIX',
        itens: [{ produtoId: p.id, quantidadeMilesimos: 1000 }],
      }),
    });
    const corpo = (await r.json()) as { pedido: { codigo: string; status: string } };
    expect(r.status, JSON.stringify(corpo)).toBe(201);
    const pago = await api(`${URL_API}/api/loja/pedidos/${corpo.pedido.codigo}/simular-pagamento`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(((await pago.json()) as { pedido: { status: string } }).pedido.status).toBe('PAGO');
  });

  it('"Avise-me quando chegar": pedido público num esgotado (CORS, limite de corpo) e lista na retaguarda', async () => {
    const t = await entrar('ketlyn');
    const cat = (await (await api(`${URL_API}/api/loja/catalogo`)).json()) as { produtos: { id: string }[] };
    const alvo = cat.produtos[cat.produtos.length - 1]!;
    await api(`${URL_API}/api/produtos/${alvo.id}/esgotado`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` },
      body: JSON.stringify({ esgotado: true }),
    });
    const corpo = { produtoId: alvo.id, nome: 'Ana', whatsapp: '(11) 98888-7777', aceite: true };
    const r = await api(`${URL_API}/api/loja/avise-me`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
    expect(r.status, await r.clone().text()).toBe(201);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    const grande = await api(`${URL_API}/api/loja/avise-me`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...corpo, nome: 'a'.repeat(5000) }),
    });
    expect(grande.status).toBe(413);
    const lista = (await (await api(`${URL_API}/api/avise-me`, { headers: { authorization: `Bearer ${t}` } })).json()) as { produtos: { produtoId: string }[] };
    expect(lista.produtos.some((p) => p.produtoId === alvo.id)).toBe(true);
  });

  it('GET com content-type JSON e sem corpo funciona (o site manda assim; o Fastify ignora corpo em GET)', async () => {
    const r = await api(`${URL_API}/api/loja/catalogo`, { headers: { 'content-type': 'application/json' } });
    expect(r.status).toBe(200);
  });

  it('rota inexistente = 404', async () => {
    expect((await api(`${URL_API}/api/nada`)).status).toBe(404);
  });

  it('banco pronto: exporta, importa num banco novo, entra e cria pedido com número seguinte', async () => {
    const dados = await exportarDados(banco);
    expect(dados.tabelas.produto!.length).toBeGreaterThanOrEqual(30);
    expect(dados.tabelas.foto_produto!.length).toBeGreaterThan(0);
    const novo = await bancoMemoria();
    // ida e volta pelo JSON, como no navegador
    expect(await importarDados(novo, JSON.parse(JSON.stringify(dados)), migracoes)).toBe(true);
    expect(await versaoGravada(novo)).toBe(VERSAO_DEMO);
    for (const [t, linhas] of Object.entries(dados.tabelas)) {
      const [l] = await novo.query<{ n: unknown }>(`SELECT count(*) AS n FROM ${t}`);
      expect(Number(l!.n), t).toBe(linhas.length);
    }
    // bytea (foto) volta igual
    const [a] = await banco.query<{ h: string }>('SELECT md5(dados) AS h FROM foto_produto ORDER BY id LIMIT 1');
    const [b] = await novo.query<{ h: string }>('SELECT md5(dados) AS h FROM foto_produto ORDER BY id LIMIT 1');
    expect(b!.h).toBe(a!.h);
    const api2 = fetchInterno(await criarProcessador(novo));
    const login = await api2(`${URL_API}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ login: 'bruna', senha: 'demo-1234' }),
    });
    expect(login.status).toBe(200);
    // identidade: próximo pedido não colide com os carregados
    const [max] = await novo.query<{ m: number }>('SELECT max(numero) AS m FROM pedido_online');
    const [prox] = await novo.query<{ n: unknown }>(`SELECT nextval(pg_get_serial_sequence('pedido_online', 'numero')) AS n`);
    expect(Number(prox!.n)).toBe(Number(max!.m) + 1);
  });

  it('banco pronto de outra versão ou com outras migrações é recusado', async () => {
    const dados = await exportarDados(banco);
    const novo = await bancoMemoria();
    expect(await importarDados(novo, { ...dados, versao: VERSAO_DEMO + 1 }, migracoes)).toBe(false);
    expect(await importarDados(novo, { ...dados, migracoes: dados.migracoes.slice(1) }, migracoes)).toBe(false);
  });

  it('segunda preparação não semeia de novo; depois de zerar, semeia', async () => {
    expect(await prepararBanco(banco, { migracoes })).toBe(false);
    await zerarBanco(banco);
    expect(await prepararBanco(banco, { migracoes })).toBe(true);
  });
});
