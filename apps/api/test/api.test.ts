import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eanDoLivrinho } from '@frutas/dominio';
import { comToken, novoContexto, type Contexto } from './ajuda.ts';
import { URL_PHP } from './ajudaPhp.ts';

let ctx: Contexto;
beforeAll(async () => {
  ctx = await novoContexto();
});
afterAll(async () => {
  await ctx.fechar();
});

async function req(
  token: string | null,
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  payload?: unknown,
) {
  const r = await ctx.app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload: payload as object }),
    headers: token ? comToken(token) : {},
  });
  return { status: r.statusCode, corpo: r.body ? (r.json() as any) : null };
}

async function criarProduto(dados: Record<string, unknown>) {
  const r = await req(ctx.tokens.admin, 'POST', '/api/produtos', dados);
  expect(r.status, JSON.stringify(r.corpo)).toBe(201);
  return r.corpo as { id: string };
}

describe('autenticação e perfis', () => {
  it('recusa senha errada com mensagem genérica', async () => {
    const r = await req(null, 'POST', '/api/auth/login', { login: 'ketlyn', senha: 'errada' });
    expect(r.status).toBe(401);
    expect(r.corpo.erro).toBe('login ou senha inválidos');
  });

  it('freio de senha: 5 erros do mesmo endereço bloqueiam esse endereço naquele login (429), mesmo com a senha certa', async () => {
    const de = (ip: string, senha: string) =>
      ctx.app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: ip, payload: { login: 'caixa1', senha } });
    for (let i = 0; i < 5; i++) {
      expect((await de('203.0.113.7', `errada-${i}`)).statusCode).toBe(401);
    }
    const r = await de('203.0.113.7', 'senha-de-teste-123');
    expect(r.statusCode).toBe(429);
    expect((r.json() as any).erro).toMatch(/muitas tentativas/i);
    // outro login segue entrando normalmente
    expect((await req(null, 'POST', '/api/auth/login', { login: 'juridico', senha: 'senha-de-teste-123' })).status).toBe(200);
  });

  it('freio de senha não tranca a conta para os outros: a senha certa de outro endereço entra (auth-02/infra-02)', async () => {
    const de = (ip: string, senha: string) =>
      ctx.app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: ip, payload: { login: 'ketlyn', senha } });
    // Atacante anônimo: 5 erros de um endereço e mais 1 de cada um de outros 5 endereços.
    for (let i = 0; i < 5; i++) expect((await de('198.51.100.1', `chute-${i}`)).statusCode).toBe(401);
    for (let i = 0; i < 5; i++) expect((await de(`198.51.100.${10 + i}`, 'chute')).statusCode).toBe(401);
    expect((await de('198.51.100.1', 'chute-x')).statusCode).toBe(429);
    // A dona, de outro endereço, com a senha certa: entra.
    const dona = await de('192.0.2.50', 'senha-de-teste-123');
    expect(dona.statusCode, dona.body).toBe(200);
  });

  it('login inexistente e senha errada: mesma resposta (401, mesma mensagem)', async () => {
    const a = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '192.0.2.71', payload: { login: 'nao.existe.zz', senha: 'x' } });
    const b = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '192.0.2.72', payload: { login: 'juridico', senha: 'x' } });
    expect(a.statusCode).toBe(401);
    expect(b.statusCode).toBe(401);
    expect(a.body).toBe(b.body);
  });

  it.runIf(URL_PHP)('respostas da API saem com cache-control: no-store (infra-05)', async () => {
    const r = await ctx.app.inject({ method: 'GET', url: '/api/clientes', headers: comToken(ctx.tokens.admin) });
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const login = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { login: 'nao.existe', senha: 'x' } });
    expect(login.headers['cache-control']).toBe('no-store');
  });

  it('exige login nas rotas internas', async () => {
    expect((await req(null, 'GET', '/api/produtos')).status).toBe(401);
  });

  it('identifica o usuário logado', async () => {
    const r = await req(ctx.tokens.operador, 'GET', '/api/auth/eu');
    expect(r.corpo.usuario).toMatchObject({ login: 'caixa1', perfil: 'OPERADOR' });
  });

  it('só ADMIN cria usuários', async () => {
    const novo = { nome: 'Novo', login: 'novo.func', senha: '12345678', perfil: 'OPERADOR' };
    expect((await req(ctx.tokens.operador, 'POST', '/api/usuarios', novo)).status).toBe(403);
    expect((await req(ctx.tokens.admin, 'POST', '/api/usuarios', novo)).status).toBe(201);
  });

  it('não deixa o admin remover o próprio acesso', async () => {
    const eu = (await req(ctx.tokens.admin, 'GET', '/api/auth/eu')).corpo.usuario;
    const r = await req(ctx.tokens.admin, 'PATCH', `/api/usuarios/${eu.id}`, { ativo: false });
    expect(r.status).toBe(400);
  });

  it('logout invalida o token', async () => {
    const login = await req(null, 'POST', '/api/auth/login', { login: 'juridico', senha: 'senha-de-teste-123' });
    const token = login.corpo.token as string;
    expect((await req(token, 'GET', '/api/auth/eu')).status).toBe(200);
    await req(token, 'POST', '/api/auth/logout');
    expect((await req(token, 'GET', '/api/auth/eu')).status).toBe(401);
  });
});

describe('produtos e códigos do livrinho', () => {
  it('somente ADMIN cria e altera produto e preço (resposta da cliente, pergunta 10)', async () => {
    const dados = { codigoCurto: 1, nome: 'Morango (bandeja)', unidade: 'BANDEJA', precoCentavos: 1200 };
    expect((await req(ctx.tokens.operador, 'POST', '/api/produtos', dados)).status).toBe(403);
    expect((await req(ctx.tokens.consulta, 'POST', '/api/produtos', dados)).status).toBe(403);
    const p = await criarProduto(dados);
    expect((await req(ctx.tokens.operador, 'PATCH', `/api/produtos/${p.id}`, { precoCentavos: 1 })).status).toBe(403);
    const alterado = await req(ctx.tokens.admin, 'PATCH', `/api/produtos/${p.id}`, { precoCentavos: 1300 });
    expect(alterado.corpo.precoCentavos).toBe(1300);
    expect(alterado.corpo.versao).toBe(2);
    const log = await ctx.banco.query<{ campo: string; valor_anterior: string; valor_novo: string }>(
      "SELECT campo, valor_anterior, valor_novo FROM log_alteracao WHERE entidade_id = $1 AND campo = 'preco_centavos'",
      [p.id],
    );
    expect(log).toEqual([{ campo: 'preco_centavos', valor_anterior: '1200', valor_novo: '1300' }]);
  });

  it('recusa código curto repetido', async () => {
    const r = await req(ctx.tokens.admin, 'POST', '/api/produtos', {
      codigoCurto: 1,
      nome: 'Outro',
      unidade: 'UN',
      precoCentavos: 100,
    });
    expect(r.status).toBe(409);
  });

  it('recusa unidade desconhecida e EAN inválido', async () => {
    const base = { codigoCurto: 900, nome: 'X', precoCentavos: 100 };
    expect((await req(ctx.tokens.admin, 'POST', '/api/produtos', { ...base, unidade: 'LITRO' })).status).toBe(400);
    expect(
      (await req(ctx.tokens.admin, 'POST', '/api/produtos', { ...base, unidade: 'UN', codigosBarras: ['7891000100104'] }))
        .status,
    ).toBe(400);
  });

  it('caixa resolve código digitado, EAN do livrinho, EAN de fábrica e nome', async () => {
    await criarProduto({ codigoCurto: 2, nome: 'Laranja pera', unidade: 'KG', precoCentavos: 599 });
    await criarProduto({
      codigoCurto: 50,
      nome: 'Suco de uva 300ml',
      unidade: 'GARRAFA',
      precoCentavos: 850,
      codigosBarras: ['7891000100103'],
    });
    const t = ctx.tokens.operador;
    const porCodigo = await req(t, 'GET', '/api/produtos/resolver?entrada=2');
    expect(porCodigo.corpo.produtos.map((p: any) => p.nome)).toEqual(['Laranja pera']);

    const porLivrinho = await req(t, 'GET', `/api/produtos/resolver?entrada=${eanDoLivrinho(2)}`);
    expect(porLivrinho.corpo.produtos[0].codigoCurto).toBe(2);

    const comQuantidade = await req(t, 'GET', '/api/produtos/resolver?entrada=' + encodeURIComponent('1,5*2'));
    expect(comQuantidade.corpo.interpretada).toMatchObject({ tipo: 'CODIGO_CURTO', codigo: 2, quantidade: 1500 });

    const porFabrica = await req(t, 'GET', '/api/produtos/resolver?entrada=7891000100103');
    expect(porFabrica.corpo.produtos[0].nome).toBe('Suco de uva 300ml');

    const porNome = await req(t, 'GET', '/api/produtos/resolver?entrada=laranja');
    expect(porNome.corpo.produtos).toHaveLength(1);

    const inexistente = await req(t, 'GET', '/api/produtos/resolver?entrada=777');
    expect(inexistente.corpo.produtos).toEqual([]);
  });

  it('livrinho lista código curto, EAN imprimível e preço', async () => {
    const r = await req(ctx.tokens.consulta, 'GET', '/api/livrinho');
    expect(r.status).toBe(200);
    const laranja = r.corpo.find((i: any) => i.codigoCurto === 2);
    expect(laranja).toMatchObject({ nome: 'Laranja pera', eanLivrinho: eanDoLivrinho(2), precoCentavos: 599 });
  });

  it('tecla rápida do caixa: botaoCaixa (padrão false) e icone (padrão null) em todas as respostas', async () => {
    const semNada = await criarProduto({ codigoCurto: 60, nome: 'Chuchu', unidade: 'KG', precoCentavos: 499 });
    expect(semNada).toMatchObject({ botaoCaixa: false, icone: null });
    const p = await criarProduto({
      codigoCurto: 61,
      nome: 'Banana prata',
      unidade: 'KG',
      precoCentavos: 699,
      botaoCaixa: true,
      icone: '🍌',
    });
    expect(p).toMatchObject({ botaoCaixa: true, icone: '🍌' });
    expect((await req(ctx.tokens.operador, 'GET', `/api/produtos/${p.id}`)).corpo).toMatchObject({ botaoCaixa: true, icone: '🍌' });
    const lista = (await req(ctx.tokens.consulta, 'GET', '/api/produtos')).corpo;
    expect(lista.find((x: any) => x.id === p.id)).toMatchObject({ botaoCaixa: true, icone: '🍌' });
    expect(lista.every((x: any) => typeof x.botaoCaixa === 'boolean' && 'icone' in x)).toBe(true);
  });

  it('PATCH troca e tira o ícone (só ADMIN), com histórico; recusa ícone vazio ou longo', async () => {
    const p = await criarProduto({ codigoCurto: 62, nome: 'Pimenta', unidade: 'KG', precoCentavos: 1999 });
    expect((await req(ctx.tokens.operador, 'PATCH', `/api/produtos/${p.id}`, { botaoCaixa: true })).status).toBe(403);
    const com = await req(ctx.tokens.admin, 'PATCH', `/api/produtos/${p.id}`, { botaoCaixa: true, icone: '🌶️' });
    expect(com.status).toBe(200);
    expect(com.corpo).toMatchObject({ botaoCaixa: true, icone: '🌶️' });
    const sem = await req(ctx.tokens.admin, 'PATCH', `/api/produtos/${p.id}`, { icone: null });
    expect(sem.corpo).toMatchObject({ botaoCaixa: true, icone: null });
    const log = await ctx.banco.query<{ campo: string }>(
      'SELECT campo FROM log_alteracao WHERE entidade_id = $1 ORDER BY ocorrido_em, campo',
      [p.id],
    );
    expect(log.map((l) => l.campo)).toEqual(expect.arrayContaining(['botao_caixa', 'icone']));
    for (const icone of ['', 'banana-prata', ' 🍌', 7]) {
      const r = await req(ctx.tokens.admin, 'PATCH', `/api/produtos/${p.id}`, { icone });
      expect(r.status, String(icone)).toBe(400);
    }
    const base = { codigoCurto: 63, nome: 'Y', unidade: 'UN', precoCentavos: 100 };
    expect((await req(ctx.tokens.admin, 'POST', '/api/produtos', { ...base, icone: '123456789' })).status).toBe(400);
    expect((await req(ctx.tokens.admin, 'POST', '/api/produtos', { ...base, botaoCaixa: 'sim' })).status).toBe(400);
  });

  it('operador marca "acabou o morango"; site passa a mostrar esgotado', async () => {
    const p = await criarProduto({ codigoCurto: 3, nome: 'Abacaxi', unidade: 'UN', precoCentavos: 900, vendidoOnline: true });
    await req(ctx.tokens.admin, 'POST', '/api/compras', { itens: [{ produtoId: p.id, quantidadeMilesimos: 10_000 }] });
    expect((await req(ctx.tokens.admin, 'GET', `/api/produtos/${p.id}`)).corpo.site.rotulo).toBe('DISPONIVEL');
    expect((await req(ctx.tokens.consulta, 'POST', `/api/produtos/${p.id}/esgotado`, { esgotado: true })).status).toBe(403);
    const r = await req(ctx.tokens.operador, 'POST', `/api/produtos/${p.id}/esgotado`, { esgotado: true });
    expect(r.corpo.site.rotulo).toBe('ESGOTADO');
  });
});

describe('busca de produto', () => {
  it.runIf(URL_PHP)('% e _ na busca são texto, não curinga (injecao-06)', async () => {
    await criarProduto({ codigoCurto: 15, nome: 'Melancia', unidade: 'KG', precoCentavos: 300 });
    const r = await req(ctx.tokens.admin, 'GET', '/api/produtos?busca=%25');
    expect(r.status).toBe(200);
    expect(r.corpo).toEqual([]);
    expect((await req(ctx.tokens.admin, 'GET', '/api/produtos?busca=lanci')).corpo.map((p: any) => p.nome)).toContain('Melancia');
  });
});

describe('estoque e compras', () => {
  it('compra soma no saldo e guarda o histórico com custo', async () => {
    const p = await criarProduto({ codigoCurto: 10, nome: 'Banana prata', unidade: 'KG', precoCentavos: 699 });
    const compra = await req(ctx.tokens.operador, 'POST', '/api/compras', {
      itens: [{ produtoId: p.id, quantidadeMilesimos: 20_500, custoUnitarioCentavos: 350 }],
    });
    expect(compra.status).toBe(201);
    const produto = (await req(ctx.tokens.admin, 'GET', `/api/produtos/${p.id}`)).corpo;
    expect(produto.saldoMilesimos).toBe(20_500);
    const movs = (await req(ctx.tokens.admin, 'GET', `/api/estoque/${p.id}/movimentacoes`)).corpo;
    expect(movs).toHaveLength(1);
    expect(movs[0]).toMatchObject({ tipo: 'ENTRADA', deltaMilesimos: 20_500, custoUnitarioCentavos: 350 });
  });

  it('recusa quantidade fracionada em produto por unidade', async () => {
    const p = await criarProduto({ codigoCurto: 11, nome: 'Coco', unidade: 'UN', precoCentavos: 500 });
    const r = await req(ctx.tokens.admin, 'POST', '/api/compras', {
      itens: [{ produtoId: p.id, quantidadeMilesimos: 1500 }],
    });
    expect(r.status).toBe(400);
  });

  it('perda exige motivo, diminui o saldo e só ADMIN lança (provisório)', async () => {
    const p = await criarProduto({ codigoCurto: 12, nome: 'Mamão', unidade: 'UN', precoCentavos: 700 });
    await req(ctx.tokens.admin, 'POST', '/api/compras', { itens: [{ produtoId: p.id, quantidadeMilesimos: 5000 }] });
    const ajuste = { produtoId: p.id, tipo: 'PERDA', deltaMilesimos: -2000, motivo: 'estragou' };
    expect((await req(ctx.tokens.operador, 'POST', '/api/estoque/ajustes', ajuste)).status).toBe(403);
    const r = await req(ctx.tokens.admin, 'POST', '/api/estoque/ajustes', ajuste);
    expect(r.corpo.saldoMilesimos).toBe(3000);
    expect((await req(ctx.tokens.admin, 'POST', '/api/estoque/ajustes', { ...ajuste, deltaMilesimos: 1000 })).status).toBe(400);
  });

  it.runIf(URL_PHP)('tetos: valores absurdos recebem 400 e não quebram os relatórios (injecao-02)', async () => {
    const p = await criarProduto({ codigoCurto: 13, nome: 'Tamarindo', unidade: 'KG', precoCentavos: 900 });
    const gigante = 9_000_000_000_000_000_000;
    const compras = [
      { produtoId: p.id, quantidadeMilesimos: 1000, custoUnitarioCentavos: gigante },
      { produtoId: p.id, quantidadeMilesimos: gigante, custoUnitarioCentavos: 100 },
      { produtoId: p.id, quantidadeMilesimos: 1_000_000_001 },
      { produtoId: p.id, quantidadeMilesimos: 1000, custoUnitarioCentavos: 100_000_001 },
    ];
    for (const item of compras) {
      const r = await req(ctx.tokens.operador, 'POST', '/api/compras', { itens: [item] });
      expect(r.status, JSON.stringify(item)).toBe(400);
    }
    // Cada campo no teto, mas o total (R$ 1 trilhão) passa do teto da compra (injecao-02-bypass): 400.
    const noTeto = await req(ctx.tokens.operador, 'POST', '/api/compras', {
      itens: [{ produtoId: p.id, quantidadeMilesimos: 1_000_000_000, custoUnitarioCentavos: 100_000_000 }],
    });
    expect(noTeto.status, JSON.stringify(noTeto.corpo)).toBe(400);
    // Total exatamente no teto (R$ 100 milhões) ainda passa, e o total é inteiro exato.
    const ok = await req(ctx.tokens.operador, 'POST', '/api/compras', {
      itens: [{ produtoId: p.id, quantidadeMilesimos: 1_000_000_000, custoUnitarioCentavos: 10_000 }],
    });
    expect(ok.status, JSON.stringify(ok.corpo)).toBe(201);
    const [c] = await ctx.banco.query<{ t: unknown }>('SELECT total_centavos AS t FROM compra WHERE id = $1', [ok.corpo.id]);
    expect(Number(c!.t)).toBe(10_000_000_000);
    const ajuste = { produtoId: p.id, tipo: 'AJUSTE', deltaMilesimos: -gigante, motivo: 'contagem' };
    expect((await req(ctx.tokens.admin, 'POST', '/api/estoque/ajustes', ajuste)).status).toBe(400);
    expect((await req(ctx.tokens.admin, 'PATCH', `/api/produtos/${p.id}`, { margemSegurancaMilesimos: gigante })).status).toBe(400);
    const hoje = new Date().toISOString().slice(0, 10);
    for (const rel of ['margem', 'resultado']) {
      const r = await req(ctx.tokens.admin, 'GET', `/api/relatorios/${rel}?de=${hoje}&ate=${hoje}`);
      expect(r.status, `${rel}: ${JSON.stringify(r.corpo)}`).toBe(200);
    }
  });
});

describe('fiado semanal do atacado', () => {
  async function criarCliente(nome: string) {
    const r = await req(ctx.tokens.operador, 'POST', '/api/clientes', { nome, tipo: 'ATACADO', telefone: '11 99999-0000' });
    expect(r.status).toBe(201);
    return r.corpo.id as string;
  }
  const lancar = (token: string, clienteId: string, corpo: Record<string, unknown>) =>
    req(token, 'POST', `/api/clientes/${clienteId}/lancamentos`, corpo);

  it('cenário da cliente: semana de R$ 2.000, paga R$ 1.000 na segunda, saldo rola para a semana seguinte', async () => {
    const id = await criarCliente('Pizzaria do Zé');
    const op = ctx.tokens.operador;
    // Semana (no passado, pois a API recusa datas futuras): terça 20/10/2026 a domingo 25/10; pagamento na segunda 26/10.
    const lancamentos = [
      { tipo: 'DEBITO', valorCentavos: 120_000, descricao: '10 cx morango', ocorridoEm: '2026-10-20T10:00:00-03:00' },
      { tipo: 'DEBITO', valorCentavos: 80_000, descricao: '5 cx morango', ocorridoEm: '2026-10-25T09:00:00-03:00' },
      { tipo: 'PAGAMENTO', valorCentavos: 100_000, formaPagamento: 'PIX', ocorridoEm: '2026-10-26T11:00:00-03:00' },
    ];
    for (const l of lancamentos) expect((await lancar(op, id, l)).status).toBe(201);

    const semana1 = (await req(ctx.tokens.consulta, 'GET', `/api/clientes/${id}/extrato?data=2026-10-26`)).corpo;
    expect(semana1.ciclo).toMatchObject({ inicio: '2026-10-20', diaPagamento: '2026-10-26' });
    expect(semana1).toMatchObject({ saldoAnterior: 0, totalDebitos: 200_000, totalCreditos: 100_000, saldoFinal: 100_000 });

    expect((await lancar(op, id, { tipo: 'DEBITO', valorCentavos: 50_000, ocorridoEm: '2026-10-28T08:00:00-03:00' })).status).toBe(201);
    const semana2 = (await req(ctx.tokens.admin, 'GET', `/api/clientes/${id}/extrato?data=2026-10-29`)).corpo;
    expect(semana2).toMatchObject({ saldoAnterior: 100_000, totalDebitos: 50_000, saldoFinal: 150_000 });

    const saldos = (await req(ctx.tokens.admin, 'GET', '/api/fiado/saldos')).corpo;
    expect(saldos.find((s: any) => s.clienteId === id).saldoCentavos).toBe(150_000);
  });

  it('saldo inicial do caderno só por ADMIN', async () => {
    const id = await criarCliente('Adega Boa');
    expect((await lancar(ctx.tokens.operador, id, { tipo: 'SALDO_INICIAL', valorCentavos: 30_000 })).status).toBe(403);
    expect((await lancar(ctx.tokens.admin, id, { tipo: 'SALDO_INICIAL', valorCentavos: 30_000 })).status).toBe(201);
  });

  it('saldo inicial é um só por cliente; para corrigir, estorna o antigo inteiro e lança de novo', async () => {
    const id = await criarCliente('Quitanda Duplicada');
    const primeiro = await lancar(ctx.tokens.admin, id, { tipo: 'SALDO_INICIAL', valorCentavos: 30_000 });
    expect(primeiro.status).toBe(201);
    const repetido = await lancar(ctx.tokens.admin, id, { tipo: 'SALDO_INICIAL', valorCentavos: 30_000 });
    expect(repetido.status).toBe(400);
    expect(repetido.corpo.erro).toMatch(/já tem saldo inicial/);
    // estorno parcial não libera
    expect((await lancar(ctx.tokens.admin, id, { tipo: 'ESTORNO_DEBITO', valorCentavos: 10_000, estornaId: primeiro.corpo.id })).status).toBe(201);
    expect((await lancar(ctx.tokens.admin, id, { tipo: 'SALDO_INICIAL', valorCentavos: 25_000 })).status).toBe(400);
    // estornado por inteiro: pode lançar o valor certo
    expect((await lancar(ctx.tokens.admin, id, { tipo: 'ESTORNO_DEBITO', valorCentavos: 20_000, estornaId: primeiro.corpo.id })).status).toBe(201);
    expect((await lancar(ctx.tokens.admin, id, { tipo: 'SALDO_INICIAL', valorCentavos: 25_000 })).status).toBe(201);
  });

  it('estorno exige o lançamento original, do tipo certo, sem ultrapassar o valor', async () => {
    const id = await criarCliente('Padaria Sol');
    const pag = await lancar(ctx.tokens.operador, id, { tipo: 'PAGAMENTO', valorCentavos: 10_000 });
    const pagId = pag.corpo.id;
    expect((await lancar(ctx.tokens.admin, id, { tipo: 'ESTORNO_PAGAMENTO', valorCentavos: 10_000 })).status).toBe(400);
    expect((await lancar(ctx.tokens.admin, id, { tipo: 'ESTORNO_DEBITO', valorCentavos: 10_000, estornaId: pagId })).status).toBe(400);
    expect((await lancar(ctx.tokens.operador, id, { tipo: 'ESTORNO_PAGAMENTO', valorCentavos: 10_000, estornaId: pagId })).status).toBe(403);
    expect((await lancar(ctx.tokens.admin, id, { tipo: 'ESTORNO_PAGAMENTO', valorCentavos: 6_000, estornaId: pagId })).status).toBe(201);
    expect((await lancar(ctx.tokens.admin, id, { tipo: 'ESTORNO_PAGAMENTO', valorCentavos: 5_000, estornaId: pagId })).status).toBe(400);
  });

  it('extrato: estorno de pagamento abate dos pagamentos, não soma nas entregas', async () => {
    const id = await criarCliente('Sacolão Estorno');
    expect((await lancar(ctx.tokens.operador, id, { tipo: 'DEBITO', valorCentavos: 15_000, ocorridoEm: '2026-10-21T10:00:00-03:00' })).status).toBe(201);
    const pag = await lancar(ctx.tokens.operador, id, { tipo: 'PAGAMENTO', valorCentavos: 20_000, ocorridoEm: '2026-10-22T10:00:00-03:00' });
    expect(pag.status).toBe(201);
    const est = await lancar(ctx.tokens.admin, id, {
      tipo: 'ESTORNO_PAGAMENTO',
      valorCentavos: 20_000,
      estornaId: pag.corpo.id,
      ocorridoEm: '2026-10-23T10:00:00-03:00',
    });
    expect(est.status).toBe(201);
    const e = (await req(ctx.tokens.admin, 'GET', `/api/clientes/${id}/extrato?data=2026-10-26`)).corpo;
    expect(e).toMatchObject({
      totalDebitos: 15_000,
      totalCreditos: 0,
      totalEntregas: 15_000,
      totalEstornosEntrega: 0,
      totalPagamentos: 20_000,
      totalEstornosPagamento: 20_000,
      saldoFinal: 15_000,
    });
  });

  it('recusa lançamento com data no futuro e cliente inexistente', async () => {
    const id = await criarCliente('Restaurante Lua');
    expect((await lancar(ctx.tokens.operador, id, { tipo: 'DEBITO', valorCentavos: 100, ocorridoEm: '2099-01-01T00:00:00Z' })).status).toBe(400);
    expect((await lancar(ctx.tokens.operador, '0192f3a1-0000-7000-8000-000000000000', { tipo: 'DEBITO', valorCentavos: 100 })).status).toBe(404);
  });

  it.runIf(URL_PHP)('recusa data absurda no passado (antes de 2000) no fiado e na compra (injecao-03)', async () => {
    const id = await criarCliente('Quitanda Antiga');
    const r = await lancar(ctx.tokens.operador, id, { tipo: 'PAGAMENTO', valorCentavos: 100, formaPagamento: 'PIX', ocorridoEm: '1000-01-01T00:00:00Z' });
    expect(r.status).toBe(400);
    const p = await criarProduto({ codigoCurto: 14, nome: 'Jaca', unidade: 'KG', precoCentavos: 500 });
    const c = await req(ctx.tokens.admin, 'POST', '/api/compras', { ocorridoEm: '1000-01-01T00:00:00Z', itens: [{ produtoId: p.id, quantidadeMilesimos: 1000 }] });
    expect(c.status).toBe(400);
  });

  it.runIf(URL_PHP)('sem login: 401 antes de validar o corpo (não revela os campos) (injecao-04)', async () => {
    const r = await req(null, 'POST', '/api/clientes/0192f3a1-0000-7000-8000-000000000000/lancamentos', {});
    expect(r.status).toBe(401);
    expect(JSON.stringify(r.corpo)).not.toMatch(/valorCentavos/);
  });
});

describe('busca de clientes', () => {
  const ids: Record<string, string> = {};
  const nomes = async (q: string) =>
    ((await req(ctx.tokens.admin, 'GET', `/api/clientes?${q}`)).corpo as any[]).map((c) => c.nome as string);

  beforeAll(async () => {
    const criar = async (dados: Record<string, unknown>) => {
      const r = await req(ctx.tokens.admin, 'POST', '/api/clientes', dados);
      expect(r.status, JSON.stringify(r.corpo)).toBe(201);
      return r.corpo.id as string;
    };
    ids.padaria = await criar({ nome: 'Padaria Pão Quente', tipo: 'ATACADO' });
    ids.bomPreco = await criar({ nome: 'Mercado Bom Preço', tipo: 'ATACADO', telefone: '(11) 98888-7777' });
    ids.zeca = await criar({ nome: 'Zeca Lanches', tipo: 'ATACADO', responsavel: 'Seu Pãozinho' });
    ids.acougue = await criar({ nome: 'AÇOUGUE CENTRAL', tipo: 'ATACADO' });
    ids.inativoDevendo = await criar({ nome: 'Pastelaria Fechou Devendo', tipo: 'ATACADO' });
    ids.inativoQuite = await criar({ nome: 'Pastelaria Fechou Quite', tipo: 'ATACADO' });
    const lancar = (id: string, tipo: string, valorCentavos: number) =>
      req(ctx.tokens.admin, 'POST', `/api/clientes/${id}/lancamentos`, { tipo, valorCentavos, ocorridoEm: '2026-10-20T10:00:00-03:00' });
    expect((await lancar(ids.inativoDevendo, 'DEBITO', 30_000)).status).toBe(201);
    expect((await lancar(ids.inativoQuite, 'DEBITO', 10_000)).status).toBe(201);
    expect((await lancar(ids.inativoQuite, 'PAGAMENTO', 10_000)).status).toBe(201);
    for (const id of [ids.inativoDevendo, ids.inativoQuite]) {
      expect((await req(ctx.tokens.admin, 'PATCH', `/api/clientes/${id}`, { ativo: false })).status).toBe(200);
    }
  });

  it('ignora acento e maiúsculas: "pao" acha "Pão", "Bom Preco" acha "Bom Preço", "acougue" acha "AÇOUGUE"', async () => {
    expect(await nomes('busca=pao')).toContain('Padaria Pão Quente');
    expect(await nomes('busca=Bom%20Preco')).toEqual(['Mercado Bom Preço']);
    expect(await nomes('busca=acougue')).toEqual(['AÇOUGUE CENTRAL']);
    expect(await nomes('busca=P%C3%83O')).toContain('Padaria Pão Quente'); // "PÃO"
  });

  it('quem tem o termo no NOME vem antes de quem casa só pelo responsável', async () => {
    const r = await nomes('busca=pao');
    expect(r).toEqual(['Padaria Pão Quente', 'Zeca Lanches']);
  });

  it('busca pelo telefone com ou sem pontuação', async () => {
    expect(await nomes('busca=98888-7777')).toEqual(['Mercado Bom Preço']);
    expect(await nomes('busca=988887777')).toEqual(['Mercado Bom Preço']);
  });

  it('caracteres curinga do LIKE (%, _) são tratados como texto', async () => {
    expect(await nomes('busca=%25')).toEqual([]);
    expect(await nomes('busca=_')).toEqual([]);
  });

  it('inativos ficam fora; comDivida=true traz inativos com saldo devedor (e saldoCentavos na resposta)', async () => {
    expect(await nomes('busca=pastelaria')).toEqual([]);
    const r = (await req(ctx.tokens.admin, 'GET', '/api/clientes?busca=pastelaria&comDivida=true')).corpo as any[];
    expect(r.map((c) => [c.nome, c.ativo, c.saldoCentavos])).toEqual([['Pastelaria Fechou Devendo', false, 30_000]]);
    expect((await nomes('busca=pastelaria&incluirInativos=true')).sort()).toEqual([
      'Pastelaria Fechou Devendo',
      'Pastelaria Fechou Quite',
    ]);
    const todos = (await req(ctx.tokens.admin, 'GET', '/api/clientes?comDivida=true')).corpo as any[];
    expect(todos.some((c) => c.nome === 'Mercado Bom Preço' && c.saldoCentavos === 0)).toBe(true);
    expect(todos.some((c) => c.nome === 'Pastelaria Fechou Quite')).toBe(false);
  });
});
