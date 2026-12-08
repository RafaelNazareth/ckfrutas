import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comToken, novoContexto, type Contexto } from './ajuda.ts';

/** Rota pública da loja virtual (doc 20 §3.3): catálogo sem login. */

let ctx: Contexto;
type Chave = 'banana' | 'abacaxi' | 'maracuja' | 'cenoura' | 'mel' | 'caixa' | 'inativo';
const ids = {} as Record<Chave, string>;
let catalogo: { status: number; headers: Record<string, unknown>; corpo: any };

async function admin(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) {
  const r = await ctx.app.inject({
    method,
    url,
    headers: comToken(ctx.tokens.admin),
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  if (r.statusCode >= 300) throw new Error(`${method} ${url} → ${r.statusCode}: ${r.body}`);
  return r.json() as any;
}

async function produto(chave: Chave, dados: Record<string, unknown>, compraMilesimos = 0) {
  const p = await admin('POST', '/api/produtos', dados);
  ids[chave] = p.id;
  if (compraMilesimos > 0) {
    await admin('POST', '/api/compras', {
      itens: [{ produtoId: p.id, quantidadeMilesimos: compraMilesimos, custoUnitarioCentavos: 123 }],
    });
  }
  return p.id as string;
}

async function pegarCatalogo() {
  const r = await ctx.app.inject({ method: 'GET', url: '/api/loja/catalogo' });
  return { status: r.statusCode, headers: r.headers as Record<string, unknown>, corpo: r.json() as any };
}

beforeAll(async () => {
  ctx = await novoContexto();
  const frutas = (await admin('POST', '/api/categorias', { nome: 'Frutas' })).id;
  const legumes = (await admin('POST', '/api/categorias', { nome: 'Legumes' })).id;
  await admin('POST', '/api/categorias', { nome: 'Verduras' }); // sem produto listado: não aparece

  await produto(
    'banana',
    {
      codigoCurto: 1,
      nome: 'Banana prata',
      unidade: 'KG',
      precoCentavos: 699,
      precoAtacadoCentavos: 549,
      categoriaId: frutas,
      vendidoOnline: true,
      descricaoSite: 'Banana madura, do CEASA',
      botaoCaixa: true,
      icone: '🍌',
      margemSegurancaMilesimos: 2000,
    },
    20_000,
  );
  await ctx.banco.query(`UPDATE produto SET foto_url = 'https://exemplo.com/banana.jpg' WHERE id = $1`, [ids.banana]);
  await produto(
    'abacaxi',
    { codigoCurto: 2, nome: 'Abacaxi pérola', unidade: 'UN', precoCentavos: 899, categoriaId: frutas, vendidoOnline: true },
    10_000,
  );
  // Esgotado manual ("acabou o maracujá") mesmo com saldo.
  await produto(
    'maracuja',
    { codigoCurto: 3, nome: 'Maracujá azedo', unidade: 'KG', precoCentavos: 1299, categoriaId: frutas, vendidoOnline: true },
    5_000,
  );
  await admin('POST', `/api/produtos/${ids.maracuja}/esgotado`, { esgotado: true });
  // Saldo igual à margem de segurança: nada disponível no site.
  await produto(
    'cenoura',
    {
      codigoCurto: 4,
      nome: 'Cenoura',
      unidade: 'KG',
      precoCentavos: 599,
      categoriaId: legumes,
      vendidoOnline: true,
      margemSegurancaMilesimos: 3_000,
    },
    3_000,
  );
  // Sem categoria e sem estoque nenhum.
  await produto('mel', { codigoCurto: 5, nome: 'Mel silvestre', unidade: 'UN', precoCentavos: 2990, vendidoOnline: true });
  // Não listados: fora do site; inativo.
  await produto('caixa', { codigoCurto: 6, nome: 'Caixa de tomate', unidade: 'CAIXA', precoCentavos: 13900, categoriaId: legumes }, 5_000);
  await produto(
    'inativo',
    { codigoCurto: 7, nome: 'Alho roxo', unidade: 'KG', precoCentavos: 3999, categoriaId: legumes, vendidoOnline: true },
    5_000,
  );
  await admin('PATCH', `/api/produtos/${ids.inativo}`, { ativo: false });

  catalogo = await pegarCatalogo();
});
afterAll(async () => {
  await ctx.fechar();
});

const porId = (id: string) => catalogo.corpo.produtos.find((p: any) => p.id === id);

describe('GET /api/loja/catalogo (pública)', () => {
  it('responde sem login', () => {
    expect(catalogo.status, JSON.stringify(catalogo.corpo)).toBe(200);
    expect(catalogo.corpo.loja).toMatchObject({ nome: 'CK Frutas', whatsapp: null, pagamentos: ['PIX', 'CARTAO'], prazoReservaMinutos: 30 });
    expect(JSON.stringify(catalogo.corpo.loja)).not.toMatch(/pix_?chave/i);
    expect(Number.isNaN(Date.parse(catalogo.corpo.geradoEm))).toBe(false);
    expect(new Date(catalogo.corpo.geradoEm).toISOString()).toBe(catalogo.corpo.geradoEm);
  });

  it('também responde com token de qualquer perfil (não depende de login)', async () => {
    const r = await ctx.app.inject({ method: 'GET', url: '/api/loja/catalogo', headers: comToken(ctx.tokens.consulta) });
    expect(r.statusCode).toBe(200);
  });

  it('só lista produtos ativos e vendidos online, ordenados por categoria e nome', () => {
    const nomes = catalogo.corpo.produtos.map((p: any) => p.nome);
    expect(nomes).toEqual(['Abacaxi pérola', 'Banana prata', 'Maracujá azedo', 'Cenoura', 'Mel silvestre']);
    expect(porId(ids.caixa)).toBeUndefined();
    expect(porId(ids.inativo)).toBeUndefined();
  });

  it('calcula a situação: esgotado manual e saldo ≤ margem viram ESGOTADO', () => {
    expect(porId(ids.banana).situacao).toBe('DISPONIVEL'); // 20 kg − 2 kg de margem
    expect(porId(ids.abacaxi).situacao).toBe('DISPONIVEL');
    expect(porId(ids.maracuja).situacao).toBe('ESGOTADO');
    expect(porId(ids.cenoura).situacao).toBe('ESGOTADO');
    expect(porId(ids.mel).situacao).toBe('ESGOTADO');
  });

  it('volta a DISPONIVEL quando o esgotado manual é desmarcado', async () => {
    await admin('POST', `/api/produtos/${ids.maracuja}/esgotado`, { esgotado: false });
    const r = await pegarCatalogo();
    expect(r.corpo.produtos.find((p: any) => p.id === ids.maracuja).situacao).toBe('DISPONIVEL');
    await admin('POST', `/api/produtos/${ids.maracuja}/esgotado`, { esgotado: true });
  });

  it('expõe só os campos do contrato (sem saldo, margem, atacado, custo…)', () => {
    expect(Object.keys(catalogo.corpo).sort()).toEqual(['categorias', 'geradoEm', 'loja', 'produtos']);
    for (const p of catalogo.corpo.produtos) {
      expect(Object.keys(p).sort()).toEqual(
        [
          'categoria',
          'codigoCurto',
          'descricao',
          'fotoUrl',
          'fracionavel',
          'icone',
          'id',
          'nome',
          'precoCentavos',
          'situacao',
          'unidade',
        ].sort(),
      );
    }
    const texto = JSON.stringify(catalogo.corpo);
    for (const proibido of ['saldo', 'reservado', 'margem', 'atacado', 'custo', 'esgotadoManual', '"disponivel":']) {
      expect(texto.toLowerCase()).not.toContain(proibido.toLowerCase());
    }
  });

  it('preenche os campos do produto', () => {
    expect(porId(ids.banana)).toEqual({
      id: ids.banana,
      codigoCurto: 1,
      nome: 'Banana prata',
      categoria: 'Frutas',
      unidade: 'KG',
      fracionavel: true,
      precoCentavos: 699,
      icone: '🍌',
      fotoUrl: 'https://exemplo.com/banana.jpg',
      descricao: 'Banana madura, do CEASA',
      situacao: 'DISPONIVEL',
    });
    expect(porId(ids.abacaxi)).toMatchObject({ unidade: 'UN', fracionavel: false, icone: null, fotoUrl: null, descricao: null });
    expect(porId(ids.mel).categoria).toBeNull();
  });

  it('lista só as categorias com produto listado, em ordem alfabética', () => {
    expect(catalogo.corpo.categorias).toEqual(['Frutas', 'Legumes']);
  });

  it('libera CORS para GET e manda cache curto', () => {
    expect(catalogo.headers['access-control-allow-origin']).toBe('*');
    expect(catalogo.headers['cache-control']).toBe('public, max-age=60');
  });

  it('responde ao preflight OPTIONS sem login', async () => {
    const r = await ctx.app.inject({
      method: 'OPTIONS',
      url: '/api/loja/catalogo',
      headers: { origin: 'https://ckfrutas.github.io', 'access-control-request-method': 'GET' },
    });
    expect(r.statusCode).toBe(204);
    expect(r.headers['access-control-allow-origin']).toBe('*');
    expect(String(r.headers['access-control-allow-methods'])).toContain('GET');
    expect(String(r.headers['access-control-allow-methods'])).not.toContain('POST');
  });

  it('não libera CORS nas rotas internas', async () => {
    const r = await ctx.app.inject({ method: 'GET', url: '/api/produtos', headers: comToken(ctx.tokens.admin) });
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });
});
