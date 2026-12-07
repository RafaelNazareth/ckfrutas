import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comToken, novoContexto, type Contexto } from './ajuda.ts';
import { identificarImagem, LIMITE_FOTO_BYTES } from '../src/fotos.ts';
import { semearFotos, type ClienteFotos } from '../src/scripts/fotosDemo.ts';

/** Foto real do produto: upload (só ADMIN), rota pública com cache longo e fotoUrl em todas as telas. */

// ---------------------------------------------------------------- imagens mínimas válidas (em memória)

/** PNG 1×1 transparente (67 bytes). */
const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
    '1f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

/** PNG com largura/altura trocadas no IHDR (a API não confere CRC; só cabeçalho). */
function png(largura: number, altura: number): Buffer {
  const b = Buffer.from(PNG_1X1);
  b.writeUInt32BE(largura, 16);
  b.writeUInt32BE(altura, 20);
  return b;
}

/** JPEG mínimo: SOI, APP0 curto, SOF0 com 3×2, EOI. */
function jpeg(largura: number, altura: number): Buffer {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]);
  const sof = Buffer.alloc(19);
  sof.writeUInt16BE(0xffc0, 0);
  sof.writeUInt16BE(17, 2); // tamanho do segmento
  sof[4] = 8; // bits
  sof.writeUInt16BE(altura, 5);
  sof.writeUInt16BE(largura, 7);
  sof[9] = 3;
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.from([0xff, 0xd9])]);
}

function riff(chunk: string, dados: Buffer): Buffer {
  const cab = Buffer.alloc(20);
  cab.write('RIFF', 0, 'ascii');
  cab.writeUInt32LE(4 + 8 + dados.length, 4);
  cab.write('WEBP', 8, 'ascii');
  cab.write(chunk, 12, 'ascii');
  cab.writeUInt32LE(dados.length, 16);
  return Buffer.concat([cab, dados]);
}

/** WebP sem perdas (VP8L): assinatura 0x2f + 14 bits (largura-1) + 14 bits (altura-1). */
function webpVp8l(largura: number, altura: number): Buffer {
  const d = Buffer.alloc(10);
  d[0] = 0x2f;
  const bits = ((largura - 1) & 0x3fff) | (((altura - 1) & 0x3fff) << 14);
  d.writeUInt32LE(bits >>> 0, 1);
  return riff('VP8L', d);
}

/** WebP com perdas (VP8): frame tag (3) + 9d 01 2a + largura/altura 14 bits LE. */
function webpVp8(largura: number, altura: number): Buffer {
  const d = Buffer.alloc(10);
  d[3] = 0x9d;
  d[4] = 0x01;
  d[5] = 0x2a;
  d.writeUInt16LE(largura & 0x3fff, 6);
  d.writeUInt16LE(altura & 0x3fff, 8);
  return riff('VP8 ', d);
}

/** WebP estendido (VP8X): flags (4) + largura-1 e altura-1 em 24 bits LE. */
function webpVp8x(largura: number, altura: number): Buffer {
  const d = Buffer.alloc(10);
  d.writeUIntLE(largura - 1, 4, 3);
  d.writeUIntLE(altura - 1, 7, 3);
  return riff('VP8X', d);
}

// ---------------------------------------------------------------- unidade: identificar pelos bytes

describe('identificarImagem (bytes mágicos)', () => {
  it('reconhece PNG, JPEG e os 3 tipos de WebP com largura/altura', () => {
    expect(identificarImagem(PNG_1X1)).toEqual({ tipo: 'image/png', largura: 1, altura: 1 });
    expect(identificarImagem(png(640, 480))).toEqual({ tipo: 'image/png', largura: 640, altura: 480 });
    expect(identificarImagem(jpeg(3, 2))).toEqual({ tipo: 'image/jpeg', largura: 3, altura: 2 });
    expect(identificarImagem(webpVp8l(800, 600))).toEqual({ tipo: 'image/webp', largura: 800, altura: 600 });
    expect(identificarImagem(webpVp8(320, 240))).toEqual({ tipo: 'image/webp', largura: 320, altura: 240 });
    expect(identificarImagem(webpVp8x(1200, 900))).toEqual({ tipo: 'image/webp', largura: 1200, altura: 900 });
  });

  it('JPEG sem SOF legível vale, mas sem tamanho', () => {
    expect(identificarImagem(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toEqual({ tipo: 'image/jpeg', largura: null, altura: null });
  });

  it('recusa o que não é imagem aceita', () => {
    expect(identificarImagem(Buffer.from('não sou imagem'))).toBeNull();
    expect(identificarImagem(Buffer.from('GIF89a......', 'ascii'))).toBeNull();
    expect(identificarImagem(Buffer.alloc(0))).toBeNull();
    expect(identificarImagem(Buffer.from('RIFF\0\0\0\0WAVEfmt ', 'binary'))).toBeNull();
  });
});

// ---------------------------------------------------------------- API

let ctx: Contexto;
let produtoId: string;

async function req(
  token: string | null,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS',
  url: string,
  payload?: unknown,
  headers: Record<string, string> = {},
) {
  const r = await ctx.app.inject({
    method,
    url,
    headers: { ...(token ? comToken(token) : {}), ...headers },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  let corpo: any = null;
  try {
    corpo = r.json();
  } catch {
    corpo = null;
  }
  return { status: r.statusCode, headers: r.headers as Record<string, unknown>, corpo, bruto: r.rawPayload };
}

const enviarFoto = (token: string, id: string, dados: Buffer, tipo = 'image/png', query = '') =>
  req(token, 'POST', `/api/produtos/${id}/foto${query}`, dados, { 'content-type': tipo });

async function criarProduto(codigoCurto: number, nome: string, extra: Record<string, unknown> = {}) {
  const r = await req(ctx.tokens.admin, 'POST', '/api/produtos', {
    codigoCurto,
    nome,
    unidade: 'KG',
    precoCentavos: 699,
    vendidoOnline: true,
    ...extra,
  });
  if (r.status !== 201) throw new Error(r.status + JSON.stringify(r.corpo));
  return r.corpo.id as string;
}

const fotoIdDe = (url: string) => url.replace('/api/loja/fotos/', '');

beforeAll(async () => {
  ctx = await novoContexto();
  produtoId = await criarProduto(1, 'Banana prata', { botaoCaixa: true, icone: '🍌' });
  // compra para o pedido do site ter saldo
  const r = await req(ctx.tokens.admin, 'POST', '/api/compras', {
    itens: [{ produtoId, quantidadeMilesimos: 50_000, custoUnitarioCentavos: 300 }],
  });
  if (r.status >= 300) throw new Error(JSON.stringify(r.corpo));
});

afterAll(async () => {
  await ctx?.fechar();
});

describe('POST /api/produtos/:id/foto', () => {
  it('sem foto: fotoUrl null em produtos, caixa e catálogo da loja', async () => {
    const outro = await criarProduto(90, 'Sem foto');
    expect((await req(ctx.tokens.admin, 'GET', `/api/produtos/${outro}`)).corpo.fotoUrl).toBeNull();
    const cat = await req(null, 'GET', '/api/loja/catalogo');
    expect(cat.corpo.produtos.find((p: any) => p.id === outro).fotoUrl).toBeNull();
  });

  it('ADMIN envia PNG: grava, aponta e todas as telas trazem a mesma fotoUrl', async () => {
    const antes = (await req(ctx.tokens.admin, 'GET', `/api/produtos/${produtoId}`)).corpo;
    const r = await enviarFoto(ctx.tokens.admin, produtoId, PNG_1X1);
    expect(r.status).toBe(200);
    expect(r.corpo.fotoUrl).toMatch(/^\/api\/loja\/fotos\/[0-9a-f-]{36}$/);
    const url = r.corpo.fotoUrl as string;

    const [linha] = await ctx.banco.query<any>('SELECT * FROM foto_produto WHERE id = $1', [fotoIdDe(url)]);
    expect(linha.produto_id).toBe(produtoId);
    expect(linha.tipo).toBe('image/png');
    expect(linha.bytes).toBe(PNG_1X1.length);
    expect(linha.largura).toBe(1);
    expect(linha.altura).toBe(1);
    expect(linha.criado_por).not.toBeNull();

    const depois = (await req(ctx.tokens.admin, 'GET', `/api/produtos/${produtoId}`)).corpo;
    expect(depois.fotoUrl).toBe(url);
    expect(depois.versao).toBe(antes.versao + 1);

    const lista = (await req(ctx.tokens.consulta, 'GET', '/api/produtos')).corpo;
    expect(lista.find((p: any) => p.id === produtoId).fotoUrl).toBe(url);

    const resolver = (await req(ctx.tokens.operador, 'GET', '/api/produtos/resolver?entrada=1')).corpo;
    expect(resolver.produtos[0].fotoUrl).toBe(url);

    const caixa = (await req(ctx.tokens.operador, 'GET', '/api/caixa/catalogo')).corpo;
    expect(caixa.produtos.find((p: any) => p.id === produtoId).fotoUrl).toBe(url);

    const livrinho = (await req(ctx.tokens.consulta, 'GET', '/api/livrinho')).corpo;
    expect(livrinho.find((p: any) => p.codigoCurto === 1).fotoUrl).toBe(url);

    const cat = (await req(null, 'GET', '/api/loja/catalogo')).corpo;
    expect(cat.produtos.find((p: any) => p.id === produtoId).fotoUrl).toBe(url);

    // auditoria igual ao PATCH
    const logs = await ctx.banco.query<any>(
      `SELECT * FROM log_alteracao WHERE entidade = 'produto' AND entidade_id = $1 AND campo = 'foto_id'`,
      [produtoId],
    );
    expect(logs).toHaveLength(1);
    expect(logs[0].valor_novo).toBe(fotoIdDe(url));
  });

  it('a versão do catálogo do caixa muda quando a foto muda', async () => {
    const v1 = (await req(ctx.tokens.operador, 'GET', '/api/caixa/catalogo')).corpo.versao;
    await enviarFoto(ctx.tokens.admin, produtoId, png(2, 2));
    const v2 = (await req(ctx.tokens.operador, 'GET', '/api/caixa/catalogo')).corpo.versao;
    expect(v2).not.toBe(v1);
  });

  it('aceita WebP e JPEG; o tipo gravado vem dos bytes, não do cabeçalho', async () => {
    const w = await enviarFoto(ctx.tokens.admin, produtoId, webpVp8l(10, 20), 'image/webp');
    expect(w.status).toBe(200);
    const j = await enviarFoto(ctx.tokens.admin, produtoId, jpeg(30, 40), 'image/png'); // header mente
    expect(j.status).toBe(200);
    const [l] = await ctx.banco.query<any>('SELECT tipo, largura, altura FROM foto_produto WHERE id = $1', [
      fotoIdDe(j.corpo.fotoUrl),
    ]);
    expect(l).toEqual({ tipo: 'image/jpeg', largura: 30, altura: 40 });
  });

  it('guarda o crédito da foto (?credito=)', async () => {
    const r = await enviarFoto(ctx.tokens.admin, produtoId, PNG_1X1, 'image/png', `?credito=${encodeURIComponent('Fulano · CC BY 4.0 · Wikimedia')}`);
    expect(r.status).toBe(200);
    const [l] = await ctx.banco.query<any>('SELECT credito FROM foto_produto WHERE id = $1', [fotoIdDe(r.corpo.fotoUrl)]);
    expect(l.credito).toBe('Fulano · CC BY 4.0 · Wikimedia');
  });

  it('OPERADOR e CONSULTA recebem 403; sem login 401', async () => {
    expect((await enviarFoto(ctx.tokens.operador, produtoId, PNG_1X1)).status).toBe(403);
    expect((await enviarFoto(ctx.tokens.consulta, produtoId, PNG_1X1)).status).toBe(403);
    expect((await req(null, 'POST', `/api/produtos/${produtoId}/foto`, PNG_1X1, { 'content-type': 'image/png' })).status).toBe(401);
    expect((await req(ctx.tokens.operador, 'DELETE', `/api/produtos/${produtoId}/foto`)).status).toBe(403);
  });

  it('arquivo que não é imagem → 400 em português (mesmo com content-type de imagem)', async () => {
    const r = await enviarFoto(ctx.tokens.admin, produtoId, Buffer.from('isto é um texto qualquer'), 'image/png');
    expect(r.status).toBe(400);
    expect(r.corpo.erro).toMatch(/imagem/i);
    const gif = await enviarFoto(ctx.tokens.admin, produtoId, Buffer.from('GIF89a\x01\x00\x01\x00', 'binary'), 'image/gif');
    expect(gif.status).toBe(400);
    expect(gif.corpo.erro).toMatch(/WebP|JPEG|PNG/);
    const json = await req(ctx.tokens.admin, 'POST', `/api/produtos/${produtoId}/foto`, { foto: 'x' });
    expect(json.status).toBe(400);
    const vazio = await enviarFoto(ctx.tokens.admin, produtoId, Buffer.alloc(0));
    expect(vazio.status).toBe(400);
  });

  it('acima de 2 MB → recusa com mensagem em português', async () => {
    const grande = Buffer.concat([PNG_1X1, Buffer.alloc(LIMITE_FOTO_BYTES)]);
    const r = await enviarFoto(ctx.tokens.admin, produtoId, grande);
    expect([400, 413]).toContain(r.status);
    expect(r.corpo.erro).toMatch(/2 MB/);
    // exatamente no limite passa (o bodyLimit global de 1 MB não vale nesta rota)
    const noLimite = Buffer.concat([PNG_1X1, Buffer.alloc(LIMITE_FOTO_BYTES - PNG_1X1.length)]);
    expect((await enviarFoto(ctx.tokens.admin, produtoId, noLimite)).status).toBe(200);
  });

  it('as outras rotas continuam com o limite global de 1 MB', async () => {
    const r = await req(ctx.tokens.admin, 'PATCH', `/api/produtos/${produtoId}`, JSON.stringify({ nome: 'x'.repeat(1_100_000) }), {
      'content-type': 'application/json',
    });
    expect(r.status).toBe(413);
  });

  it('produto inexistente → 404 (e não grava foto)', async () => {
    const antes = await ctx.banco.query<any>('SELECT count(*)::int AS n FROM foto_produto');
    const r = await enviarFoto(ctx.tokens.admin, randomUUID(), PNG_1X1);
    expect(r.status).toBe(404);
    expect((await req(ctx.tokens.admin, 'DELETE', `/api/produtos/${randomUUID()}/foto`)).status).toBe(404);
    const depois = await ctx.banco.query<any>('SELECT count(*)::int AS n FROM foto_produto');
    expect(depois[0].n).toBe(antes[0].n);
  });
});

describe('GET /api/loja/fotos/:fotoId (pública)', () => {
  it('devolve os mesmos bytes, content-type, cache imutável, ETag e CORS *', async () => {
    const dados = webpVp8x(64, 48);
    const { corpo } = await enviarFoto(ctx.tokens.admin, produtoId, dados, 'image/webp');
    const id = fotoIdDe(corpo.fotoUrl);
    const r = await req(null, 'GET', corpo.fotoUrl);
    expect(r.status).toBe(200);
    expect(Buffer.compare(r.bruto, dados)).toBe(0);
    expect(r.headers['content-type']).toBe('image/webp');
    expect(r.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(r.headers['etag']).toBe(`"${id}"`);
    expect(r.headers['access-control-allow-origin']).toBe('*');

    const cond = await req(null, 'GET', corpo.fotoUrl, undefined, { 'if-none-match': `"${id}"` });
    expect(cond.status).toBe(304);

    const pre = await req(null, 'OPTIONS', corpo.fotoUrl, undefined, {
      origin: 'https://ckfrutas.github.io',
      'access-control-request-method': 'GET',
    });
    expect(pre.status).toBe(204);
    expect(pre.headers['access-control-allow-origin']).toBe('*');
  });

  it('404 para id inexistente ou inválido (com CORS)', async () => {
    const r = await req(null, 'GET', `/api/loja/fotos/${randomUUID()}`);
    expect(r.status).toBe(404);
    expect(r.headers['access-control-allow-origin']).toBe('*');
    expect((await req(null, 'GET', '/api/loja/fotos/nao-e-uuid')).status).toBe(404);
  });
});

describe('trocar e remover foto', () => {
  it('trocar mantém a antiga no banco (e servindo) e muda a URL', async () => {
    const p = await criarProduto(70, 'Manga palmer');
    const a = (await enviarFoto(ctx.tokens.admin, p, png(5, 5))).corpo.fotoUrl;
    const b = (await enviarFoto(ctx.tokens.admin, p, png(6, 6))).corpo.fotoUrl;
    expect(b).not.toBe(a);
    const fotos = await ctx.banco.query<any>('SELECT id FROM foto_produto WHERE produto_id = $1', [p]);
    expect(fotos).toHaveLength(2);
    expect((await req(ctx.tokens.admin, 'GET', `/api/produtos/${p}`)).corpo.fotoUrl).toBe(b);
    expect((await req(null, 'GET', a)).status).toBe(200); // link antigo (cache do site) continua válido
  });

  it('DELETE zera a fotoUrl e mantém a linha; volta ao foto_url antigo se houver', async () => {
    const p = await criarProduto(71, 'Abacate');
    await ctx.banco.query(`UPDATE produto SET foto_url = 'https://exemplo.com/abacate.jpg' WHERE id = $1`, [p]);
    expect((await req(ctx.tokens.admin, 'GET', `/api/produtos/${p}`)).corpo.fotoUrl).toBe('https://exemplo.com/abacate.jpg');
    const url = (await enviarFoto(ctx.tokens.admin, p, PNG_1X1)).corpo.fotoUrl;
    expect((await req(ctx.tokens.admin, 'GET', `/api/produtos/${p}`)).corpo.fotoUrl).toBe(url);

    const versao = (await req(ctx.tokens.admin, 'GET', `/api/produtos/${p}`)).corpo.versao;
    const d = await req(ctx.tokens.admin, 'DELETE', `/api/produtos/${p}/foto`);
    expect(d.status).toBe(200);
    expect(d.corpo).toEqual({ fotoUrl: null });
    const depois = (await req(ctx.tokens.admin, 'GET', `/api/produtos/${p}`)).corpo;
    expect(depois.fotoUrl).toBe('https://exemplo.com/abacate.jpg'); // foto_url legado continua valendo
    expect(depois.versao).toBe(versao + 1);
    const [{ n }] = await ctx.banco.query<any>('SELECT count(*)::int AS n FROM foto_produto WHERE produto_id = $1', [p]);
    expect(n).toBe(1);
    const [{ foto_id }] = await ctx.banco.query<any>('SELECT foto_id FROM produto WHERE id = $1', [p]);
    expect(foto_id).toBeNull();
    expect((await req(null, 'GET', url)).status).toBe(200);
  });

  it('DELETE sem foto: responde fotoUrl null sem mexer na versão', async () => {
    const p = await criarProduto(72, 'Couve');
    const versao = (await req(ctx.tokens.admin, 'GET', `/api/produtos/${p}`)).corpo.versao;
    const d = await req(ctx.tokens.admin, 'DELETE', `/api/produtos/${p}/foto`);
    expect(d.corpo).toEqual({ fotoUrl: null });
    expect((await req(ctx.tokens.admin, 'GET', `/api/produtos/${p}`)).corpo.versao).toBe(versao);
  });
});

describe('fotoUrl nos pedidos', () => {
  it('itens do pedido público e do painel trazem a foto atual do produto', async () => {
    const url = (await enviarFoto(ctx.tokens.admin, produtoId, PNG_1X1)).corpo.fotoUrl;
    const criado = await req(null, 'POST', '/api/loja/pedidos', {
      idempotencia: randomUUID(),
      cliente: { nome: 'Maria da Silva', telefone: '(11) 98765-4321' },
      entrega: { tipo: 'RETIRADA' },
      pagamento: 'PIX',
      itens: [{ produtoId, quantidadeMilesimos: 1_000 }],
    });
    expect(criado.status).toBe(201);
    expect(criado.corpo.pedido.itens[0].fotoUrl).toBe(url);
    const codigo = criado.corpo.pedido.codigo;

    expect((await req(null, 'GET', `/api/loja/pedidos/${codigo}`)).corpo.pedido.itens[0].fotoUrl).toBe(url);
    expect((await req(ctx.tokens.operador, 'GET', `/api/pedidos/${codigo}`)).corpo.itens[0].fotoUrl).toBe(url);
    const lista = (await req(ctx.tokens.operador, 'GET', '/api/pedidos')).corpo.pedidos;
    expect(lista.find((p: any) => p.codigo === codigo).itens[0].fotoUrl).toBe(url);
  });
});

describe('semearFotos (demonstração)', () => {
  /** Cliente que fala com a API pelo inject (mesmo caminho HTTP do script). */
  function clienteInject(): ClienteFotos {
    return {
      async produtos() {
        return (await req(ctx.tokens.admin, 'GET', '/api/produtos?incluirInativos=true')).corpo;
      },
      async enviar(id, dados, tipo, credito) {
        const r = await enviarFoto(ctx.tokens.admin, id, dados, tipo, `?credito=${encodeURIComponent(credito)}`);
        if (r.status !== 200) throw new Error(JSON.stringify(r.corpo));
      },
    };
  }

  it('sem fotos.json: só avisa e não faz nada', async () => {
    const pasta = await mkdtemp(join(tmpdir(), 'fotos-'));
    const avisos: string[] = [];
    const r = await semearFotos(clienteInject(), pasta, { info: () => {}, aviso: (m) => avisos.push(m) });
    expect(r).toEqual({ gravadas: 0, puladas: 0 });
    expect(avisos.join(' ')).toMatch(/fotos\.json/);
  });

  it('grava a foto dos produtos sem foto própria (crédito autor · licença · fonte) e é idempotente', async () => {
    const pasta = await mkdtemp(join(tmpdir(), 'fotos-'));
    await mkdir(join(pasta, 'fotos'));
    const semFoto = await criarProduto(80, 'Laranja pera');
    await writeFile(
      join(pasta, 'fotos.json'),
      JSON.stringify([
        { codigoCurto: 80, nome: 'Laranja pera', arquivo: 'laranja', autor: 'Fulana', licenca: 'CC BY-SA 4.0', fonte: 'Wikimedia Commons' },
        { codigoCurto: 1, nome: 'Banana prata', arquivo: 'banana', autor: 'X', licenca: 'CC0', fonte: 'Y' }, // já tem foto
        { codigoCurto: 9999, nome: 'Não existe', arquivo: 'nada', autor: 'X', licenca: 'CC0', fonte: 'Y' },
      ]),
    );
    await writeFile(join(pasta, 'fotos', 'laranja.webp'), webpVp8(100, 80));
    await writeFile(join(pasta, 'fotos', 'banana.webp'), webpVp8(100, 80));
    const log = { info: () => {}, aviso: () => {} };

    const r1 = await semearFotos(clienteInject(), pasta, log);
    expect(r1.gravadas).toBe(1);
    const p = (await req(ctx.tokens.admin, 'GET', `/api/produtos/${semFoto}`)).corpo;
    expect(p.fotoUrl).toMatch(/^\/api\/loja\/fotos\//);
    const [l] = await ctx.banco.query<any>('SELECT credito, tipo FROM foto_produto WHERE id = $1', [fotoIdDe(p.fotoUrl)]);
    expect(l).toEqual({ credito: 'Fulana · CC BY-SA 4.0 · Wikimedia Commons', tipo: 'image/webp' });

    const r2 = await semearFotos(clienteInject(), pasta, log);
    expect(r2.gravadas).toBe(0);
  });
});
