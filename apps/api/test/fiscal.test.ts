import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chaveAcessoValida, dataLocal } from '@frutas/dominio';
import { comToken, novoContexto, type Contexto } from './ajuda.ts';
import { EmissorTeste } from '../src/fiscal/teste.ts';
import { emissorPorNome } from '../src/fiscal/emissor.ts';
import { crc32, gerarZip } from '../src/fiscal/zip.ts';

/** NFC-e em MODO DE TESTE (doc 31). Datas das vendas sempre no passado. */

let ctx: Contexto;
const emissor = new EmissorTeste();
const dispositivoId = randomUUID();
let sequencia = 0;
let banana: string; // kg, R$ 6,99
let maca: string; // un, R$ 2,50
let categoriaFruta: string;

type Metodo = 'GET' | 'POST' | 'PUT';
async function req(token: string | null, method: Metodo, url: string, payload?: unknown) {
  const r = await ctx.app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload: payload as object }),
    headers: token ? comToken(token) : {},
  });
  let corpo: any = null;
  try {
    corpo = r.body ? r.json() : null;
  } catch {
    corpo = null;
  }
  return { status: r.statusCode, corpo, texto: r.body, headers: r.headers, bruto: r.rawPayload };
}

const ontem = () => new Date(Date.now() - 24 * 3600_000).toISOString();

async function vender(
  itens: { produtoId: string; q: number; preco: number }[],
  pagamentos: object[],
  opcoes: { desconto?: number; token?: string } = {},
) {
  sequencia += 1;
  const id = randomUUID();
  const total = (pagamentos as { valorCentavos: number }[]).reduce((s, p) => s + p.valorCentavos, 0);
  const r = await req(opcoes.token ?? ctx.tokens.operador, 'POST', '/api/vendas/sincronizar', {
    dispositivoId,
    dispositivoNome: 'Caixa 1',
    vendas: [
      {
        id,
        sequencia,
        criadaEm: ontem(),
        itens: itens.map((i) => ({ produtoId: i.produtoId, quantidadeMilesimos: i.q, precoUnitarioCentavos: i.preco })),
        pagamentos,
        totalCentavos: total,
        ...(opcoes.desconto ? { descontoCentavos: opcoes.desconto } : {}),
      },
    ],
  });
  expect(r.corpo.resultados[0].status, JSON.stringify(r.corpo)).toBe('APLICADA');
  return id;
}

beforeAll(async () => {
  ctx = await novoContexto({ emissorFiscal: emissor });
  categoriaFruta = (await req(ctx.tokens.admin, 'POST', '/api/categorias', { nome: 'Frutas' })).corpo.id;
  const produto = async (dados: object) => {
    const r = await req(ctx.tokens.admin, 'POST', '/api/produtos', dados);
    expect(r.status, r.texto).toBe(201);
    return r.corpo.id as string;
  };
  banana = await produto({ codigoCurto: 1, nome: 'Banana prata', unidade: 'KG', precoCentavos: 699, categoriaId: categoriaFruta });
  maca = await produto({ codigoCurto: 2, nome: 'Maçã gala', unidade: 'UN', precoCentavos: 250 });
  const compra = await req(ctx.tokens.admin, 'POST', '/api/compras', {
    ocorridoEm: new Date(Date.now() - 3 * 24 * 3600_000).toISOString(),
    itens: [
      { produtoId: banana, quantidadeMilesimos: 100_000 },
      { produtoId: maca, quantidadeMilesimos: 100_000 },
    ],
  });
  expect(compra.status, compra.texto).toBe(201);
});

afterAll(async () => {
  await ctx?.fechar();
});

describe('emissor escolhido por variável', () => {
  it('padrão é o de teste; desconhecido impede a subida', () => {
    expect(emissorPorNome(undefined).simulado).toBe(true);
    expect(emissorPorNome('TESTE').nome).toBe('teste');
    expect(() => emissorPorNome('focusnfe')).toThrow(/FISCAL_EMISSOR desconhecido/);
  });
});

describe('configuração fiscal (ADMIN)', () => {
  it('só ADMIN vê e altera', async () => {
    expect((await req(ctx.tokens.operador, 'GET', '/api/fiscal/configuracao')).status).toBe(403);
    expect((await req(ctx.tokens.consulta, 'GET', '/api/fiscal/configuracao')).status).toBe(403);
    const r = await req(ctx.tokens.admin, 'GET', '/api/fiscal/configuracao');
    expect(r.status, r.texto).toBe(200);
    expect(r.corpo).toMatchObject({ ambiente: 'TESTE', ambienteEfetivo: 'TESTE', emissor: { nome: 'teste', simulado: true }, serie: 1, cscConfigurado: false });
    expect(r.corpo.checklist.find((i: { chave: string }) => i.chave === 'emissor').ok).toBe(false);
    expect(r.corpo.produtosSemDadosFiscais.map((p: { nome: string }) => p.nome)).toEqual(['Banana prata', 'Maçã gala']);
    // Nunca expõe segredo: só indicadores.
    expect(JSON.stringify(r.corpo)).not.toMatch(/FISCAL_CSC=|senha/i);
  });

  it('valida CNPJ/IE e grava; homologação com emissor de teste continua saindo como TESTE', async () => {
    const base = { ambiente: 'HOMOLOGACAO', cnpj: '11.222.333/0001-81', inscricaoEstadual: '110.042.490.114', razaoSocial: 'CK Frutas Ltda', crt: 1, serie: 1, proximoNumero: 1, cscId: '1' };
    expect((await req(ctx.tokens.operador, 'PUT', '/api/fiscal/configuracao', base)).status).toBe(403);
    const ruim = await req(ctx.tokens.admin, 'PUT', '/api/fiscal/configuracao', { ...base, cnpj: '11.222.333/0001-80' });
    expect(ruim.status).toBe(400);
    expect(ruim.corpo.erro).toMatch(/CNPJ/);
    expect((await req(ctx.tokens.admin, 'PUT', '/api/fiscal/configuracao', base)).status).toBe(200);
    const r = await req(ctx.tokens.admin, 'GET', '/api/fiscal/configuracao');
    expect(r.corpo).toMatchObject({ ambiente: 'HOMOLOGACAO', ambienteEfetivo: 'TESTE', cnpj: '11222333000181', inscricaoEstadual: '110042490114', crt: 1, atualizadaPorNome: 'Ketlyn' });
  });
});

describe('dados fiscais de categoria e produto', () => {
  it('categoria vale para o produto; produto sobrescreve; CSOSN confere com o CRT (Simples)', async () => {
    const cat = await req(ctx.tokens.admin, 'PUT', `/api/fiscal/categorias/${categoriaFruta}`, { ncm: '0803.90.00', cfop: '5102', situacaoTributaria: '102', origem: 0 });
    expect(cat.status, cat.texto).toBe(200);
    expect((await req(ctx.tokens.operador, 'PUT', `/api/fiscal/categorias/${categoriaFruta}`, { ncm: '08039000' })).status).toBe(403);

    let p = await req(ctx.tokens.operador, 'GET', `/api/fiscal/produtos/${banana}`);
    expect(p.status).toBe(200);
    expect(p.corpo.efetivo).toEqual({ ncm: '08039000', cfop: '5102', situacaoTributaria: '102', origem: 0 });
    expect(p.corpo.faltando).toEqual([]);

    expect((await req(ctx.tokens.admin, 'PUT', `/api/fiscal/produtos/${banana}`, { cfop: '6102' })).status).toBe(400);
    expect((await req(ctx.tokens.admin, 'PUT', `/api/fiscal/produtos/${banana}`, { situacaoTributaria: '40' })).status).toBe(400);
    expect((await req(ctx.tokens.admin, 'PUT', `/api/fiscal/produtos/${banana}`, { ncm: '0803.10.00' })).status).toBe(200);
    p = await req(ctx.tokens.admin, 'GET', `/api/fiscal/produtos/${banana}`);
    expect(p.corpo.produto.ncm).toBe('08031000');
    expect(p.corpo.efetivo.ncm).toBe('08031000');
    expect(p.corpo.efetivo.cfop).toBe('5102');

    const maçã = await req(ctx.tokens.admin, 'GET', `/api/fiscal/produtos/${maca}`);
    expect(maçã.corpo.faltando).toEqual(['NCM', 'CFOP', 'CSOSN/CST', 'origem']);
    const cats = await req(ctx.tokens.consulta, 'GET', '/api/fiscal/categorias');
    expect(cats.corpo.find((c: { id: string }) => c.id === categoriaFruta).fiscal.ncm).toBe('08039000');
  });
});

describe('emissão em modo de teste', () => {
  it('operador emite logo depois da venda: nota de teste autorizada, chave de 44 dígitos e QR "sem valor fiscal"', async () => {
    const vendaId = await vender(
      [
        { produtoId: banana, q: 1235, preco: 699 },
        { produtoId: maca, q: 2000, preco: 250 },
      ],
      [{ forma: 'DINHEIRO', valorCentavos: 1363, recebidoCentavos: 2000 }],
    );
    expect((await req(ctx.tokens.consulta, 'POST', '/api/fiscal/notas', { vendaId })).status).toBe(403);
    const r = await req(ctx.tokens.operador, 'POST', '/api/fiscal/notas', { vendaId, documento: '529.982.247-25' });
    expect(r.status, r.texto).toBe(200);
    expect(r.corpo).toMatchObject({ status: 'AUTORIZADA', ambiente: 'TESTE', semValorFiscal: true, numero: 1, serie: 1, consumidor: '529.982.247-25', totalCentavos: 1363 });
    expect(chaveAcessoValida(r.corpo.chave)).toBe(true);
    expect(r.corpo.chave.slice(0, 2)).toBe('35');
    expect(r.corpo.chave.slice(6, 20)).toBe('11222333000181');
    expect(r.corpo.qrCode).toMatch(/SEM VALOR FISCAL/);
    expect(r.corpo.mensagem).toMatch(/1 item\(ns\) sem dados fiscais/);
    expect(r.corpo.pedido.itens.map((i: { ncm: string | null }) => i.ncm)).toEqual(['08031000', null]);
    expect(r.corpo.pedido.pagamentos).toEqual([{ tPag: '01', forma: 'DINHEIRO', valorCentavos: 2000, cartaoNaoIntegrado: false }]);
    expect(r.corpo.pedido.trocoCentavos).toBe(637);

    // Segunda emissão da mesma venda: recusada.
    const de_novo = await req(ctx.tokens.operador, 'POST', '/api/fiscal/notas', { vendaId });
    expect(de_novo.status).toBe(400);
    expect(de_novo.corpo.erro).toMatch(/já tem nota/);
  });

  it('CPF inválido e venda inexistente', async () => {
    const vendaId = await vender([{ produtoId: maca, q: 1000, preco: 250 }], [{ forma: 'PIX', valorCentavos: 250 }]);
    const r = await req(ctx.tokens.operador, 'POST', '/api/fiscal/notas', { vendaId, documento: '529.982.247-24' });
    expect(r.status).toBe(400);
    expect(r.corpo.erro).toMatch(/CPF inválido/);
    const nada = await req(ctx.tokens.operador, 'POST', '/api/fiscal/notas', { vendaId: randomUUID() });
    expect(nada.status).toBe(404);
    expect(nada.corpo.erro).toMatch(/ainda não chegou/);
  });

  it('desconto rateado e cartão (tPag 03, não integrado)', async () => {
    const vendaId = await vender(
      [
        { produtoId: banana, q: 1000, preco: 699 },
        { produtoId: maca, q: 3000, preco: 250 },
      ],
      [{ forma: 'CARTAO_CREDITO', valorCentavos: 1349, contaRecebimento: 'C6' }],
      { desconto: 100, token: ctx.tokens.admin },
    );
    const r = await req(ctx.tokens.admin, 'POST', '/api/fiscal/notas', { vendaId });
    expect(r.status, r.texto).toBe(200);
    const p = r.corpo.pedido;
    expect(p.descontoCentavos).toBe(100);
    expect(p.itens.map((i: { descontoCentavos: number }) => i.descontoCentavos)).toEqual([48, 52]);
    expect(p.pagamentos[0]).toMatchObject({ tPag: '03', cartaoNaoIntegrado: true });
    expect(r.corpo.numero).toBe(2);
  });

  it('venda cancelada não emite', async () => {
    const vendaId = await vender([{ produtoId: maca, q: 1000, preco: 250 }], [{ forma: 'PIX', valorCentavos: 250 }]);
    expect((await req(ctx.tokens.admin, 'POST', `/api/vendas/${vendaId}/cancelar`, { motivo: 'cliente desistiu' })).status).toBe(200);
    const r = await req(ctx.tokens.admin, 'POST', '/api/fiscal/notas', { vendaId });
    expect(r.status).toBe(400);
    expect(r.corpo.erro).toMatch(/cancelada/);
  });

  it('rejeitada: fica REJEITADA e reemite com o MESMO número; sem resposta: fica PENDENTE e não perde a venda', async () => {
    const vendaId = await vender([{ produtoId: banana, q: 500, preco: 699 }], [{ forma: 'PIX', valorCentavos: 350 }]);
    emissor.proximaFalha = 'REJEITAR';
    const r1 = await req(ctx.tokens.operador, 'POST', '/api/fiscal/notas', { vendaId, documento: '11.222.333/0001-81' });
    expect(r1.status).toBe(200);
    expect(r1.corpo).toMatchObject({ status: 'REJEITADA', codigoRetorno: '999', tentativas: 1 });
    const numero = r1.corpo.numero;

    emissor.proximaFalha = 'SEM_RESPOSTA';
    const r2 = await req(ctx.tokens.operador, 'POST', `/api/fiscal/notas/${r1.corpo.id}/reemitir`);
    expect(r2.corpo).toMatchObject({ status: 'PENDENTE', numero, tentativas: 2 });
    expect(r2.corpo.mensagem).toMatch(/venda está garantida/);

    const r3 = await req(ctx.tokens.operador, 'POST', `/api/fiscal/notas/${r1.corpo.id}/reemitir`);
    expect(r3.corpo).toMatchObject({ status: 'AUTORIZADA', numero, id: r1.corpo.id, consumidor: '11.222.333/0001-81' });
    expect((await req(ctx.tokens.operador, 'POST', `/api/fiscal/notas/${r1.corpo.id}/reemitir`)).status).toBe(409);
  });
});

describe('lista, cancelamento e exportação', () => {
  it('lista por período (CONSULTA vê; OPERADOR não)', async () => {
    const hoje = dataLocal(new Date());
    expect((await req(ctx.tokens.operador, 'GET', `/api/fiscal/notas?de=${hoje}&ate=${hoje}`)).status).toBe(403);
    const r = await req(ctx.tokens.consulta, 'GET', `/api/fiscal/notas?de=${hoje}&ate=${hoje}`);
    expect(r.status, r.texto).toBe(200);
    expect(r.corpo.modoTeste).toBe(true);
    expect(r.corpo.notas).toHaveLength(3);
    expect(r.corpo.porStatus.AUTORIZADA).toBe(3);
    const s = await req(ctx.tokens.consulta, 'GET', `/api/fiscal/notas?de=${hoje}&ate=${hoje}&status=REJEITADA`);
    expect(s.corpo.notas).toHaveLength(0);
  });

  it('vendas sem nota: inclui a do CPF inválido; não inclui cancelada nem as já autorizadas', async () => {
    const ate = dataLocal(new Date());
    const de = dataLocal(new Date(Date.now() - 3 * 24 * 3600_000));
    const r = await req(ctx.tokens.admin, 'GET', `/api/fiscal/vendas-sem-nota?de=${de}&ate=${ate}`);
    expect(r.status, r.texto).toBe(200);
    expect(r.corpo.vendas).toHaveLength(1);
    expect(r.corpo.vendas[0]).toMatchObject({ totalCentavos: 250, notaId: null });
  });

  it('cancelar: só ADMIN, justificativa de 15+ caracteres, só autorizada', async () => {
    const hoje = dataLocal(new Date());
    const lista = await req(ctx.tokens.admin, 'GET', `/api/fiscal/notas?de=${hoje}&ate=${hoje}`);
    const nota = lista.corpo.notas.find((n: { numero: number }) => n.numero === 1);
    expect((await req(ctx.tokens.operador, 'POST', `/api/fiscal/notas/${nota.id}/cancelar`, { justificativa: 'cliente desistiu da compra' })).status).toBe(403);
    const curta = await req(ctx.tokens.admin, 'POST', `/api/fiscal/notas/${nota.id}/cancelar`, { justificativa: 'desistiu' });
    expect(curta.status).toBe(400);
    expect(curta.corpo.erro).toMatch(/15 caracteres/);
    const r = await req(ctx.tokens.admin, 'POST', `/api/fiscal/notas/${nota.id}/cancelar`, { justificativa: 'cliente desistiu da compra no caixa' });
    expect(r.status, r.texto).toBe(200);
    expect(r.corpo).toMatchObject({ status: 'CANCELADA', canceladaPorNome: 'Ketlyn', justificativaCancelamento: 'cliente desistiu da compra no caixa' });
    expect((await req(ctx.tokens.admin, 'POST', `/api/fiscal/notas/${nota.id}/cancelar`, { justificativa: 'cliente desistiu da compra no caixa' })).status).toBe(409);
    // Nota cancelada libera emitir outra para a mesma venda (número novo).
    const outra = await req(ctx.tokens.admin, 'POST', '/api/fiscal/notas', { vendaId: nota.vendaId });
    expect(outra.corpo).toMatchObject({ status: 'AUTORIZADA', numero: 4 });
  });

  it('XML de uma nota e exportação do mês (CSV e ZIP)', async () => {
    const hoje = dataLocal(new Date());
    const lista = await req(ctx.tokens.consulta, 'GET', `/api/fiscal/notas?de=${hoje}&ate=${hoje}`);
    const nota = lista.corpo.notas[0];
    const xml = await req(ctx.tokens.consulta, 'GET', `/api/fiscal/notas/${nota.id}/xml`);
    expect(xml.status).toBe(200);
    expect(xml.texto).toMatch(/SEM VALOR FISCAL/);

    const mes = hoje.slice(0, 7);
    expect((await req(ctx.tokens.operador, 'GET', `/api/fiscal/exportacao.csv?mes=${mes}`)).status).toBe(403);
    const csv = await req(ctx.tokens.consulta, 'GET', `/api/fiscal/exportacao.csv?mes=${mes}`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-disposition']).toContain(`notas-fiscais-${mes}.csv`);
    const linhas = csv.texto.trim().split('\r\n');
    expect(csv.texto.startsWith('﻿')).toBe(true); // BOM: o Excel em português abre com acentos
    expect(linhas[0]).toMatch(/^Ambiente;Série;Número;Status;Chave de acesso/);
    expect(linhas).toHaveLength(5); // cabeçalho + 4 notas
    expect(csv.texto).toMatch(/Cancelada;.*cliente desistiu da compra no caixa/);

    const zip = await req(ctx.tokens.consulta, 'GET', `/api/fiscal/exportacao.zip?mes=${mes}`);
    expect(zip.status).toBe(200);
    expect(zip.headers['content-type']).toBe('application/zip');
    const bytes = zip.bruto;
    expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
    const texto = bytes.toString('latin1');
    expect(texto).toContain(`notas-fiscais-${mes}.csv`);
    expect(texto).toContain('xml-teste-sem-valor-fiscal/');
    expect(texto).toContain('-cancelamento.xml');
    expect((await req(ctx.tokens.consulta, 'GET', '/api/fiscal/exportacao.csv?mes=2026-13')).status).toBe(400);
  });
});

describe('zip', () => {
  it('CRC32 conhecido e estrutura com diretório central', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const z = gerarZip([{ nome: 'a.txt', conteudo: 'olá' }], new Date(2026, 11, 8, 10, 0, 0));
    const v = new DataView(z.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    expect(v.getUint32(z.length - 22, true)).toBe(0x06054b50);
    expect(v.getUint16(z.length - 22 + 10, true)).toBe(1);
  });
});
