import { describe, expect, it } from 'vitest';
import { calcularVenda, eanDoLivrinho, ErroValorInvalido } from '@frutas/dominio';
import { ArmazenamentoMemoria } from './armazenamento.ts';
import { atualizarCatalogo, prepararClientes } from './catalogo.ts';
import {
  adicionarItem,
  alterarQuantidade,
  criarPagamento,
  descontoDigitado,
  faltaPagar,
  montarVendaFila,
  removerItem,
  removerLinha,
  resumoDoCupom,
  totalCarrinho,
  trocoDe,
  type ItemCarrinho,
} from './carrinho.ts';
import { buscarPorNome, indexarCatalogo, pesoDigitadoParaMilesimos, resolverEntrada } from './entrada.ts';
import { aplicarResultados, dividirEmLotes, ehErroTemporario, resolverRejeitada, sincronizarFila, type CorpoSincronizar } from './fila.ts';
import type { CatalogoCaixa, ProdutoCaixa, ResultadoSync, VendaFila } from './tipos.ts';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function produto(p: Partial<ProdutoCaixa> & Pick<ProdutoCaixa, 'codigoCurto' | 'nome'>): ProdutoCaixa {
  return {
    id: U(p.codigoCurto),
    eanLivrinho: eanDoLivrinho(p.codigoCurto),
    categoriaNome: null,
    unidade: 'UN',
    fracionavel: false,
    precoCentavos: 500,
    codigosBarras: [],
    esgotado: false,
    saldoMilesimos: 0,
    ...p,
  };
}

const BANANA = produto({ codigoCurto: 1, nome: 'Banana prata', unidade: 'KG', fracionavel: true, precoCentavos: 799 });
const MACA = produto({ codigoCurto: 2, nome: 'Maçã gala', unidade: 'KG', fracionavel: true, precoCentavos: 1290 });
const SUCO = produto({ codigoCurto: 30, nome: 'Suco de uva 1L', precoCentavos: 1250, codigosBarras: ['7891000315507'] });
const indice = indexarCatalogo([BANANA, MACA, SUCO]);

function item(p: ProdutoCaixa, q: number, chave = p.nome): ItemCarrinho {
  return { chave, produto: p, quantidadeMilesimos: q, precoUnitarioCentavos: p.precoCentavos };
}

describe('entrada do código', () => {
  it('código curto de produto por kg pede o peso', () => {
    expect(resolverEntrada(indice, '1')).toMatchObject({ tipo: 'PRODUTO', produto: BANANA, quantidadeMilesimos: null, codigoLido: '1' });
  });
  it('código curto de produto por unidade entra com 1', () => {
    expect(resolverEntrada(indice, '30')).toMatchObject({ tipo: 'PRODUTO', produto: SUCO, quantidadeMilesimos: 1000 });
  });
  it('EAN "29…" do livrinho vira o código curto', () => {
    expect(resolverEntrada(indice, eanDoLivrinho(2))).toMatchObject({ tipo: 'PRODUTO', produto: MACA });
  });
  it('EAN de fábrica acha pelo código de barras', () => {
    expect(resolverEntrada(indice, '7891000315507')).toMatchObject({ tipo: 'PRODUTO', produto: SUCO, quantidadeMilesimos: 1000 });
  });
  it('multiplicador: 3*30 e 1,5*1', () => {
    expect(resolverEntrada(indice, '3*30')).toMatchObject({ produto: SUCO, quantidadeMilesimos: 3000 });
    expect(resolverEntrada(indice, '1,5*1')).toMatchObject({ produto: BANANA, quantidadeMilesimos: 1500 });
  });
  it('fração em produto por unidade é recusada', () => {
    expect(resolverEntrada(indice, '1,5*30')).toMatchObject({ tipo: 'ERRO' });
  });
  it('código não cadastrado e EAN com dígito errado dão erro claro', () => {
    expect(resolverEntrada(indice, '999')).toEqual({ tipo: 'ERRO', mensagem: 'Código 999 não cadastrado' });
    expect(resolverEntrada(indice, '7891000315508')).toMatchObject({ tipo: 'ERRO' });
    expect(resolverEntrada(indice, '7891000100103')).toMatchObject({ tipo: 'ERRO', mensagem: expect.stringContaining('não cadastrado') });
  });
  it('letras viram busca por nome, sem acento', () => {
    const r = resolverEntrada(indice, 'maca');
    expect(r).toMatchObject({ tipo: 'BUSCA', resultados: [MACA] });
    expect(buscarPorNome(indice, 'UVA')).toEqual([SUCO]);
    expect(buscarPorNome(indice, 'a').map((p) => p.nome)).toEqual(['Banana prata', 'Maçã gala', 'Suco de uva 1L']);
  });
  it('peso digitado em kg com vírgula ou gramas', () => {
    expect(pesoDigitadoParaMilesimos('1,350')).toBe(1350);
    expect(pesoDigitadoParaMilesimos('0,5')).toBe(500);
    expect(pesoDigitadoParaMilesimos('2')).toBe(2000);
    expect(pesoDigitadoParaMilesimos('350g')).toBe(350);
    expect(pesoDigitadoParaMilesimos('0')).toBeNull();
    expect(pesoDigitadoParaMilesimos('abc')).toBeNull();
    expect(pesoDigitadoParaMilesimos('1,2345')).toBeNull();
  });
});

describe('carrinho', () => {
  it('total igual ao do domínio (arredondamento por item)', () => {
    const itens = [item(BANANA, 1350), item(MACA, 777, 'm'), item(SUCO, 2000)];
    // 10,7865 → 10,79 ; 10,0233 → 10,02 ; 25,00
    expect(totalCarrinho(itens)).toBe(1079 + 1002 + 2500);
    const dominio = calcularVenda({
      itens: itens.map((i) => ({ unidade: i.produto.unidade, quantidadeMilesimos: i.quantidadeMilesimos, precoUnitarioCentavos: i.precoUnitarioCentavos })),
      pagamentos: [{ forma: 'PIX', valorCentavos: 4581 }],
      clienteId: null,
      podeDarDesconto: false,
    });
    expect(dominio.totalCentavos).toBe(totalCarrinho(itens));
  });
  it('produto por unidade soma na mesma linha; por kg vira linha nova', () => {
    let itens = adicionarItem([], item(SUCO, 1000), 'a');
    itens = adicionarItem(itens, item(SUCO, 2000), 'b');
    expect(itens).toHaveLength(1);
    expect(itens[0]!.quantidadeMilesimos).toBe(3000);
    itens = adicionarItem(itens, item(BANANA, 500), 'c');
    itens = adicionarItem(itens, item(BANANA, 700), 'd');
    expect(itens).toHaveLength(3);
    expect(removerItem(itens, 'c').map((i) => i.chave)).toEqual(['a', 'd']);
  });
  it('remover linha (X ou Del) sempre deixa o escolhido válido', () => {
    let itens = adicionarItem([], item(SUCO, 1000), 'a');
    itens = adicionarItem(itens, item(BANANA, 500), 'b');
    itens = adicionarItem(itens, item(MACA, 700), 'c');
    // Del sem alvo: remove o escolhido e escolhe o que ficou no lugar
    let r = removerLinha(itens, null, 'b')!;
    expect(r.removido.produto.nome).toBe('Banana prata');
    expect(r.itens.map((i) => i.chave)).toEqual(['a', 'c']);
    expect(r.selecionado).toBe('c');
    // X na linha escolhida (a última): escolhe a anterior
    r = removerLinha(r.itens, 'c', 'c')!;
    expect(r.selecionado).toBe('a');
    // X em outra linha: o escolhido continua
    r = removerLinha(itens, 'a', 'c')!;
    expect(r.selecionado).toBe('c');
    // escolhido que já não existe: Del remove a última
    r = removerLinha(itens, null, 'sumiu')!;
    expect(r.removido.chave).toBe('c');
    // remover a única linha
    const um = removerLinha([itens[0]!], null, null)!;
    expect(um.itens).toEqual([]);
    expect(um.selecionado).toBeNull();
    expect(removerLinha([], null, null)).toBeNull();
  });
  it('recusa quantidade fracionada em produto por unidade', () => {
    expect(() => adicionarItem([], item(SUCO, 1500), 'x')).toThrow(ErroValorInvalido);
  });
});

describe('pagamentos', () => {
  it('dinheiro com troco', () => {
    const p = criarPagamento(1079, { forma: 'DINHEIRO', valorDigitadoCentavos: 2000 });
    expect(p).toEqual({ forma: 'DINHEIRO', valorCentavos: 1079, recebidoCentavos: 2000 });
    expect(trocoDe([p])).toBe(921);
    expect(faltaPagar(1079, [p])).toBe(0);
  });
  it('dinheiro parcial + cartão', () => {
    const d = criarPagamento(5000, { forma: 'DINHEIRO', valorDigitadoCentavos: 2000 });
    expect(faltaPagar(5000, [d])).toBe(3000);
    const c = criarPagamento(3000, { forma: 'CARTAO_DEBITO', valorDigitadoCentavos: 3000, contaRecebimento: 'BRADESCO_CIELO' });
    expect(c).toEqual({ forma: 'CARTAO_DEBITO', valorCentavos: 3000, contaRecebimento: 'BRADESCO_CIELO' });
    expect(trocoDe([d, c])).toBe(0);
  });
  it('cartão sem maquininha, valor acima do que falta e valor vazio são recusados', () => {
    expect(() => criarPagamento(1000, { forma: 'CARTAO_CREDITO', valorDigitadoCentavos: 1000 })).toThrow(/maquininha/);
    expect(() => criarPagamento(1000, { forma: 'PIX', valorDigitadoCentavos: 1500 })).toThrow(/maior/);
    expect(() => criarPagamento(1000, { forma: 'PIX', valorDigitadoCentavos: null })).toThrow(/Informe/);
    expect(() => criarPagamento(0, { forma: 'PIX', valorDigitadoCentavos: 10 })).toThrow(/Nada falta/);
  });
  it('pix guarda conta só se escolhida; fiado nunca leva conta', () => {
    expect(criarPagamento(100, { forma: 'PIX', valorDigitadoCentavos: 100 })).toEqual({ forma: 'PIX', valorCentavos: 100 });
    expect(criarPagamento(100, { forma: 'PIX', valorDigitadoCentavos: 100, contaRecebimento: 'C6' }).contaRecebimento).toBe('C6');
    expect(criarPagamento(100, { forma: 'FIADO', valorDigitadoCentavos: 100, contaRecebimento: 'C6' })).toEqual({ forma: 'FIADO', valorCentavos: 100 });
  });
});

describe('montar a venda para a fila', () => {
  const base = { id: U(900), sequencia: 7, criadaEm: '2026-11-05T10:00:00.000Z', usuarioId: U(800) };
  it('payload no formato da API, com usuarioId e resumo', () => {
    const itens = [{ ...item(BANANA, 1350), codigoLido: '1', origemPeso: 'DIGITADO' as const }, item(SUCO, 2000)];
    const v = montarVendaFila({ ...base, itens, pagamentos: [{ forma: 'DINHEIRO', valorCentavos: 3579, recebidoCentavos: 5000 }] });
    expect(v.status).toBe('PENDENTE');
    expect(v.payload).toEqual({
      ...base,
      totalCentavos: 3579,
      itens: [
        { produtoId: BANANA.id, quantidadeMilesimos: 1350, precoUnitarioCentavos: 799, codigoLido: '1', origemPeso: 'DIGITADO' },
        { produtoId: SUCO.id, quantidadeMilesimos: 2000, precoUnitarioCentavos: 1250 },
      ],
      pagamentos: [{ forma: 'DINHEIRO', valorCentavos: 3579, recebidoCentavos: 5000 }],
    });
    expect(v.resumo).toMatchObject({ quantidadeItens: 2, trocoCentavos: 1421, formas: ['DINHEIRO'] });
  });
  it('soma dos pagamentos diferente do total é recusada', () => {
    expect(() => montarVendaFila({ ...base, itens: [item(SUCO, 1000)], pagamentos: [{ forma: 'PIX', valorCentavos: 100 }] })).toThrow(ErroValorInvalido);
  });
  it('fiado exige cliente', () => {
    const args = { ...base, itens: [item(SUCO, 1000)], pagamentos: [{ forma: 'FIADO' as const, valorCentavos: 1250 }] };
    expect(() => montarVendaFila(args)).toThrow(/cliente/);
    const v = montarVendaFila({ ...args, cliente: { id: U(5), nome: 'Zé', tipo: 'ATACADO' } });
    expect(v.payload.clienteId).toBe(U(5));
    expect(v.resumo.clienteNome).toBe('Zé');
  });
});

// ---------- fila ----------

function vendaFila(seq: number): VendaFila {
  return montarVendaFila({
    id: U(seq),
    sequencia: seq,
    // Recente (relativa a hoje): enviadas com mais de 30 dias saem do aparelho depois da sincronização (infra-06).
    criadaEm: new Date(Date.now() - 3_600_000).toISOString(),
    usuarioId: U(800),
    itens: [item(SUCO, 1000)],
    pagamentos: [{ forma: 'PIX', valorCentavos: 1250 }],
  });
}

async function armComVendas(n: number) {
  let id = 0;
  const arm = new ArmazenamentoMemoria(() => U(700 + id++));
  for (let i = 0; i < n; i++) await arm.adicionarVenda((seq) => vendaFila(seq));
  return arm;
}

describe('armazenamento em memória', () => {
  it('sequência cresce sem buraco e dispositivoId é estável', async () => {
    const arm = await armComVendas(3);
    expect((await arm.listarVendas()).map((v) => v.sequencia)).toEqual([1, 2, 3]);
    expect(await arm.dispositivoId()).toBe(await arm.dispositivoId());
  });
  it('se montar falhar, a sequência não avança', async () => {
    const arm = await armComVendas(1);
    await expect(arm.adicionarVenda(() => { throw new ErroValorInvalido('x'); })).rejects.toThrow();
    const v = await arm.adicionarVenda((s) => vendaFila(s));
    expect(v.sequencia).toBe(2);
  });
});

describe('aplicar resultados', () => {
  it('APLICADA/JA_APLICADA viram ENVIADA; REJEITADA guarda motivo; sem resposta continua PENDENTE', () => {
    const [a, b, c, d] = [vendaFila(1), vendaFila(2), vendaFila(3), vendaFila(4)];
    const res: ResultadoSync[] = [
      { id: a.id, status: 'APLICADA', conflitos: [{ tipo: 'PRECO_DIVERGENTE', descricao: 'x' }] },
      { id: b.id, status: 'JA_APLICADA', conflitos: [] },
      { id: c.id, status: 'REJEITADA', motivo: 'produto não existe', conflitos: [{ tipo: 'OPERACAO_REJEITADA', descricao: 'y' }] },
    ];
    const r = aplicarResultados([a, b, c, d], res, '2026-11-05T11:00:00.000Z');
    expect(r.atualizadas.map((v) => v.status)).toEqual(['ENVIADA', 'ENVIADA', 'REJEITADA', 'PENDENTE']);
    expect(r.confirmadas).toBe(2);
    expect(r.rejeitadas[0]).toMatchObject({ id: c.id, motivo: 'produto não existe', conflitos: [] });
    expect(r.comConflito.map((v) => v.id)).toEqual([a.id]);
    expect(r.atualizadas[3]!.tentativas).toBe(1);
  });
});

describe('sincronizar fila', () => {
  it('depois de enviar, apaga do aparelho as vendas já enviadas há mais de 30 dias; pendentes e rejeitadas ficam (infra-06)', async () => {
    const arm = await armComVendas(3);
    const [antiga, recente, rejeitada] = await arm.listarVendas();
    await arm.atualizarVendas([
      { ...antiga!, status: 'ENVIADA', criadaEm: '2026-10-01T10:00:00.000Z' },
      { ...recente!, status: 'ENVIADA', criadaEm: '2026-11-30T10:00:00.000Z' },
      { ...rejeitada!, status: 'REJEITADA', criadaEm: '2026-09-01T10:00:00.000Z' },
    ]);
    await arm.adicionarVenda((seq) => vendaFila(seq));
    const enviar = async (c: CorpoSincronizar) => ({ resultados: c.vendas.map((v) => ({ id: v.id, status: 'APLICADA' as const, conflitos: [] })) });
    await sincronizarFila(arm, enviar, { agora: () => new Date('2026-12-17T12:00:00.000Z') });
    // (a 4ª venda, criada "agora" pelo vendaFila, é recente em relação a qualquer data de execução ≥ 2026-12-17)
    const sobraram = await arm.listarVendas();
    expect(sobraram.map((v) => v.id).sort()).toEqual([recente!.id, rejeitada!.id, U(4)].sort());
    // A numeração não volta para trás depois de apagar.
    expect((await arm.adicionarVenda((seq) => vendaFila(seq))).sequencia).toBe(5);
  });

  it('envia em lotes, em ordem, e não reenvia o que já foi', async () => {
    const arm = await armComVendas(5);
    const chamadas: CorpoSincronizar[] = [];
    const enviar = async (c: CorpoSincronizar) => {
      chamadas.push(c);
      return { resultados: c.vendas.map((v) => ({ id: v.id, status: 'APLICADA' as const, conflitos: [] })) };
    };
    const r = await sincronizarFila(arm, enviar, { tamanhoLote: 2, dispositivoNome: 'Balcão' });
    expect(r).toMatchObject({ tipo: 'OK', enviadas: 5 });
    expect(chamadas.map((c) => c.vendas.map((v) => v.sequencia))).toEqual([[1, 2], [3, 4], [5]]);
    expect(chamadas[0]!.dispositivoNome).toBe('Balcão');
    expect(chamadas[0]!.dispositivoId).toBe(await arm.dispositivoId());
    expect(await sincronizarFila(arm, enviar)).toEqual({ tipo: 'NADA' });
    expect(chamadas).toHaveLength(3);
  });

  it('rejeitada não bloqueia as próximas e não é reenviada', async () => {
    const arm = await armComVendas(3);
    let n = 0;
    const enviar = async (c: CorpoSincronizar) => {
      n++;
      return {
        resultados: c.vendas.map((v) =>
          v.sequencia === 2 ? { id: v.id, status: 'REJEITADA' as const, motivo: 'ruim' } : { id: v.id, status: 'APLICADA' as const },
        ),
      };
    };
    const r = await sincronizarFila(arm, enviar, { tamanhoLote: 1 });
    expect(r).toMatchObject({ tipo: 'OK', enviadas: 2 });
    expect((await arm.listarVendas()).map((v) => v.status)).toEqual(['ENVIADA', 'REJEITADA', 'ENVIADA']);
    await sincronizarFila(arm, enviar);
    expect(n).toBe(3);
  });

  it('sem rede: nada muda além da tentativa; reenvio depois manda o MESMO payload', async () => {
    const arm = await armComVendas(2);
    const antes = (await arm.listarVendas()).map((v) => v.payload);
    const r = await sincronizarFila(arm, async () => {
      throw Object.assign(new Error('Sem conexão'), { status: 0 });
    });
    expect(r).toMatchObject({ tipo: 'SEM_REDE', enviadas: 0 });
    const depois = await arm.listarVendas();
    expect(depois.map((v) => [v.status, v.tentativas, v.ultimoErro])).toEqual([
      ['PENDENTE', 1, 'Sem conexão'],
      ['PENDENTE', 1, 'Sem conexão'],
    ]);
    let enviado: unknown;
    await sincronizarFila(arm, async (c) => {
      enviado = c.vendas;
      return { resultados: c.vendas.map((v) => ({ id: v.id, status: 'JA_APLICADA' as const })) };
    });
    expect(enviado).toEqual(antes);
  });

  it('erro 5xx tenta depois; 4xx do lote inteiro devolve ERRO_LOTE e para', async () => {
    expect(ehErroTemporario({ status: 503 })).toBe(true);
    expect(ehErroTemporario(new Error('x'))).toBe(true);
    expect(ehErroTemporario({ status: 400 })).toBe(false);
    const arm = await armComVendas(3);
    let n = 0;
    const r = await sincronizarFila(
      arm,
      async () => {
        n++;
        throw Object.assign(new Error('dados inválidos'), { status: 400 });
      },
      { tamanhoLote: 1 },
    );
    expect(r).toMatchObject({ tipo: 'ERRO_LOTE', status: 400, mensagem: 'dados inválidos' });
    expect(n).toBe(1);
    expect((await arm.listarVendas('PENDENTE')).length).toBe(3);
  });

  it('venda rejeitada pode ser dada por resolvida com justificativa (não some)', () => {
    const v = { ...vendaFila(1), status: 'REJEITADA' as const, motivo: 'x' };
    expect(() => resolverRejeitada(v, ' ', 'agora')).toThrow(ErroValorInvalido);
    expect(resolverRejeitada(v, 'lancei no fiado', 'agora')).toMatchObject({ status: 'RESOLVIDA', justificativa: 'lancei no fiado' });
  });

  it('divide em lotes', () => {
    expect(dividirEmLotes([1, 2, 3], 2)).toEqual([[1, 2], [3]]);
  });
});

describe('catálogo guardado', () => {
  const cat: CatalogoCaixa = { versao: 'v1', geradoEm: '2026-11-05T09:00:00.000Z', produtos: [SUCO], contasRecebimento: [], formasPagamento: ['PIX'] };
  it('baixa e guarda; depois pergunta pela versão', async () => {
    const arm = new ArmazenamentoMemoria();
    const versoes: (string | null)[] = [];
    const buscar = async (v: string | null) => {
      versoes.push(v);
      return v === 'v1' ? { versao: 'v1', alterado: false as const } : { ...cat, alterado: true as const };
    };
    expect(await atualizarCatalogo(arm, buscar)).toMatchObject({ origem: 'SERVIDOR', catalogo: cat });
    expect(await atualizarCatalogo(arm, buscar)).toMatchObject({ origem: 'SERVIDOR', catalogo: cat });
    expect(versoes).toEqual([null, 'v1']);
  });
  it('sem rede usa o guardado; sem nada guardado, NENHUM', async () => {
    const arm = new ArmazenamentoMemoria();
    const falha = async () => {
      throw new Error('sem rede');
    };
    expect(await atualizarCatalogo(arm, falha)).toMatchObject({ origem: 'NENHUM', catalogo: null });
    await arm.gravarCatalogo(cat);
    expect(await atualizarCatalogo(arm, falha)).toMatchObject({ origem: 'GUARDADO', catalogo: cat });
  });
  it('clientes: só ativos, em ordem', () => {
    const r = prepararClientes(
      [
        { id: '2', nome: 'Zé', tipo: 'ATACADO', ativo: true },
        { id: '1', nome: 'Ana', tipo: 'VAREJO', ativo: true },
        { id: '3', nome: 'Inativo', tipo: 'VAREJO', ativo: false },
      ],
      'agora',
    );
    expect(r.clientes.map((c) => c.nome)).toEqual(['Ana', 'Zé']);
  });
});

describe('alterar a quantidade de uma linha (F5)', () => {
  const itens = [item(SUCO, 1000, 'a'), item(BANANA, 1350, 'b')];
  it('troca só a linha pedida', () => {
    const r = alterarQuantidade(itens, 'a', 3000);
    expect(r.map((i) => i.quantidadeMilesimos)).toEqual([3000, 1350]);
    expect(itens[0]!.quantidadeMilesimos).toBe(1000); // não muda a lista original
  });
  it('peso também pode ser corrigido', () => {
    expect(alterarQuantidade(itens, 'b', 2100)[1]!.quantidadeMilesimos).toBe(2100);
  });
  it('recusa zero, fração em produto por unidade e linha que não existe', () => {
    expect(() => alterarQuantidade(itens, 'a', 0)).toThrow(ErroValorInvalido);
    expect(() => alterarQuantidade(itens, 'a', 1500)).toThrow(ErroValorInvalido);
    expect(() => alterarQuantidade(itens, 'x', 1000)).toThrow(ErroValorInvalido);
  });
});

describe('desconto digitado (F6)', () => {
  it('em reais', () => {
    expect(descontoDigitado('5', 10000)).toBe(500);
    expect(descontoDigitado('2,50', 10000)).toBe(250);
    expect(descontoDigitado('R$ 1,99', 10000)).toBe(199);
  });
  it('em porcentagem, arredondado para baixo no centavo', () => {
    expect(descontoDigitado('10%', 8122)).toBe(812);
    expect(descontoDigitado('2,5 %', 10000)).toBe(250);
  });
  it('vazio ou zero tira o desconto', () => {
    expect(descontoDigitado('', 10000)).toBe(0);
    expect(descontoDigitado('0', 10000)).toBe(0);
  });
  it('recusa texto inválido, mais de 100% e desconto maior que o subtotal', () => {
    expect(() => descontoDigitado('abc', 10000)).toThrow(ErroValorInvalido);
    expect(() => descontoDigitado('101%', 10000)).toThrow(ErroValorInvalido);
    expect(() => descontoDigitado('150', 10000)).toThrow(/maior que o subtotal/);
  });
});

describe('venda com desconto', () => {
  const base = { id: U(901), sequencia: 8, criadaEm: '2026-11-05T10:00:00.000Z', usuarioId: U(800) };
  it('o desconto vai no payload e o total já vem descontado', () => {
    const v = montarVendaFila({
      ...base,
      itens: [item(SUCO, 2000)],
      descontoCentavos: 300,
      podeDarDesconto: true,
      pagamentos: [{ forma: 'PIX', valorCentavos: 2200 }],
    });
    expect(v.payload.descontoCentavos).toBe(300);
    expect(v.payload.totalCentavos).toBe(2200);
  });
  it('sem permissão o desconto é recusado antes de gravar', () => {
    expect(() =>
      montarVendaFila({ ...base, itens: [item(SUCO, 2000)], descontoCentavos: 300, pagamentos: [{ forma: 'PIX', valorCentavos: 2200 }] }),
    ).toThrow(/desconto/);
  });
  it('sem desconto o payload continua igual ao de antes (sem o campo)', () => {
    const v = montarVendaFila({ ...base, itens: [item(SUCO, 1000)], pagamentos: [{ forma: 'PIX', valorCentavos: 1250 }] });
    expect('descontoCentavos' in v.payload).toBe(false);
  });
});

describe('resumo do cupom', () => {
  it('conta linhas, unidades e peso separados', () => {
    const r = resumoDoCupom([item(SUCO, 3000, 'a'), item(BANANA, 1250, 'b'), item(MACA, 870, 'c')]);
    expect(r).toEqual({ linhas: 3, unidades: 3, pesoMilesimos: 2120, subtotalCentavos: 3750 + 999 + 1122 });
  });
  it('venda vazia', () => {
    expect(resumoDoCupom([])).toEqual({ linhas: 0, unidades: 0, pesoMilesimos: 0, subtotalCentavos: 0 });
  });
});
