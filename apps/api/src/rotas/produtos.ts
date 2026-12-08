import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  abaixoDoMinimo,
  validarEstoqueMinimo,
  eanDoLivrinho,
  eanValido,
  ehUnidade,
  iconeCaixaValido,
  ICONE_CAIXA_MAX,
  ErroValorInvalido,
  interpretarEntradaCaixa,
  situacaoNoSite,
  UNIDADES,
} from '@frutas/dominio';
import { ErroHttp, exigir, parametroId, validar } from '../http.ts';
import { iso, num, type Executor } from '../banco.ts';
import { uuidv7 } from '../util.ts';
import { fotoUrlDaLinha, identificarImagem, LIMITE_FOTO_BYTES, sqlFotoUrl, urlDaFoto } from '../fotos.ts';

const unidadeSchema = z.string().refine(ehUnidade, `unidade deve ser uma de: ${Object.keys(UNIDADES).join(', ')}`);
const centavos = z.number().int().min(0).max(100_000_000_00);
const eanSchema = z.string().refine(eanValido, 'código de barras inválido (EAN-8 ou EAN-13)');
const iconeSchema = z.string().refine(iconeCaixaValido, `ícone deve ser um emoji curto (1 a ${ICONE_CAIXA_MAX} caracteres)`);

const produtoBase = z.object({
  codigoCurto: z.number().int().min(1).max(99_999),
  nome: z.string().trim().min(1).max(120),
  unidade: unidadeSchema,
  precoCentavos: centavos,
  precoAtacadoCentavos: centavos.nullable().optional(),
  categoriaId: z.uuid().nullable().optional(),
  vendidoOnline: z.boolean().optional(),
  margemSegurancaMilesimos: z.number().int().min(0).optional(),
  descricaoSite: z.string().trim().max(1000).nullable().optional(),
  codigosBarras: z.array(eanSchema).max(10).optional(),
  /** Tecla rápida do caixa (botão com ícone, agrupado pela categoria). */
  botaoCaixa: z.boolean().optional(),
  icone: iconeSchema.nullable().optional(),
  /** Estoque mínimo (milésimos; null = sem mínimo). Abaixo dele entra na lista de reposição. */
  estoqueMinimoMilesimos: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
});

interface LinhaProduto {
  id: string;
  codigo_curto: number;
  nome: string;
  categoria_id: string | null;
  categoria_nome: string | null;
  unidade: string;
  preco_centavos: unknown;
  preco_atacado_centavos: unknown;
  ativo: boolean;
  vendido_online: boolean;
  esgotado_manual: boolean;
  margem_seguranca_milesimos: unknown;
  descricao_site: string | null;
  botao_caixa: boolean;
  icone: string | null;
  versao: number;
  saldo: unknown;
  reservado: unknown;
  codigos: string[] | null;
  foto_url_tela: string | null;
  atualizado_em: unknown;
  estoque_minimo_milesimos: unknown;
}

const SELECT_PRODUTO = `
  SELECT p.id, p.codigo_curto, p.nome, p.categoria_id, c.nome AS categoria_nome, p.unidade,
         p.preco_centavos, p.preco_atacado_centavos, p.ativo, p.vendido_online, p.esgotado_manual,
         p.margem_seguranca_milesimos, p.descricao_site, p.botao_caixa, p.icone, p.versao, p.atualizado_em,
         p.estoque_minimo_milesimos,
         ${sqlFotoUrl('p')} AS foto_url_tela,
         coalesce(s.quantidade_milesimos, 0) AS saldo, coalesce(s.reservado_milesimos, 0) AS reservado,
         (SELECT array_agg(cb.codigo ORDER BY cb.codigo) FROM codigo_barras cb WHERE cb.produto_id = p.id AND cb.ativo) AS codigos
    FROM produto p
    LEFT JOIN categoria c ON c.id = p.categoria_id
    LEFT JOIN saldo_estoque s ON s.produto_id = p.id`;

function paraJson(l: LinhaProduto) {
  const saldo = num(l.saldo);
  const reservado = num(l.reservado);
  const margem = num(l.margem_seguranca_milesimos);
  const minimo = l.estoque_minimo_milesimos === null || l.estoque_minimo_milesimos === undefined ? null : num(l.estoque_minimo_milesimos);
  return {
    id: l.id,
    codigoCurto: l.codigo_curto,
    eanLivrinho: eanDoLivrinho(l.codigo_curto),
    nome: l.nome,
    categoriaId: l.categoria_id,
    categoriaNome: l.categoria_nome,
    unidade: l.unidade,
    precoCentavos: num(l.preco_centavos),
    precoAtacadoCentavos: l.preco_atacado_centavos === null ? null : num(l.preco_atacado_centavos),
    ativo: l.ativo,
    vendidoOnline: l.vendido_online,
    esgotadoManual: l.esgotado_manual,
    margemSegurancaMilesimos: margem,
    descricaoSite: l.descricao_site,
    codigosBarras: l.codigos ?? [],
    botaoCaixa: l.botao_caixa,
    icone: l.icone,
    /** Foto do produto (fotos.ts): '/api/loja/fotos/<id>', o foto_url antigo, ou null. */
    fotoUrl: fotoUrlDaLinha(l.foto_url_tela),
    versao: l.versao,
    saldoMilesimos: saldo,
    reservadoMilesimos: reservado,
    site: situacaoNoSite({
      saldo,
      reservado,
      margemSeguranca: margem,
      esgotadoManual: l.esgotado_manual,
      vendidoOnline: l.vendido_online && l.ativo,
    }),
    atualizadoEm: iso(l.atualizado_em),
    /** Estoque mínimo (null = sem mínimo) e se o saldo está igual/abaixo dele (dominio/estoque.ts). */
    estoqueMinimoMilesimos: minimo,
    abaixoDoMinimo: abaixoDoMinimo(saldo, minimo),
  };
}

async function buscarPorId(db: Executor, id: string) {
  const [l] = await db.query<LinhaProduto>(`${SELECT_PRODUTO} WHERE p.id = $1`, [id]);
  if (!l) throw new ErroHttp(404, 'produto não encontrado');
  return paraJson(l);
}

async function registrarAlteracao(
  db: Executor,
  entidadeId: string,
  campo: string,
  anterior: unknown,
  novo: unknown,
  usuarioId: string,
): Promise<void> {
  if (String(anterior) === String(novo)) return;
  await db.query(
    `INSERT INTO log_alteracao (id, entidade, entidade_id, campo, valor_anterior, valor_novo, usuario_id)
     VALUES ($1, 'produto', $2, $3, $4, $5, $6)`,
    [uuidv7(), entidadeId, campo, anterior === null ? null : String(anterior), novo === null ? null : String(novo), usuarioId],
  );
}

async function gravarCodigos(db: Executor, produtoId: string, codigos: string[]): Promise<void> {
  await db.query('UPDATE codigo_barras SET ativo = false WHERE produto_id = $1 AND ativo', [produtoId]);
  for (const codigo of new Set(codigos)) {
    await db.query('INSERT INTO codigo_barras (id, produto_id, codigo, tipo) VALUES ($1, $2, $3, $4)', [
      uuidv7(),
      produtoId,
      codigo,
      codigo.length === 8 ? 'EAN8' : 'EAN13',
    ]);
  }
}

export async function rotasProdutos(app: FastifyInstance): Promise<void> {
  const { banco } = app;

  app.get('/api/categorias', async (req) => {
    exigir(req, 'consulta.catalogo');
    return banco.query('SELECT id, nome, ordem FROM categoria ORDER BY ordem, nome');
  });

  app.post('/api/categorias', async (req, reply) => {
    exigir(req, 'produto.editar');
    const { nome, ordem } = validar(
      z.object({ nome: z.string().trim().min(1).max(60), ordem: z.number().int().optional() }),
      req.body,
    );
    const id = uuidv7();
    await banco.query('INSERT INTO categoria (id, nome, ordem) VALUES ($1, $2, $3)', [id, nome, ordem ?? 0]);
    return reply.status(201).send({ id });
  });

  app.get('/api/produtos', async (req) => {
    exigir(req, 'consulta.catalogo');
    const { busca, incluirInativos } = validar(
      z.object({ busca: z.string().trim().max(60).optional(), incluirInativos: z.enum(['true', 'false']).optional() }),
      req.query,
    );
    const filtros: string[] = [];
    const params: unknown[] = [];
    if (incluirInativos !== 'true') filtros.push('p.ativo');
    if (busca) {
      params.push(`%${busca}%`);
      filtros.push(`p.nome ILIKE $${params.length}`);
    }
    const where = filtros.length ? `WHERE ${filtros.join(' AND ')}` : '';
    const linhas = await banco.query<LinhaProduto>(`${SELECT_PRODUTO} ${where} ORDER BY p.codigo_curto`, params);
    return linhas.map(paraJson);
  });

  /** Resolve o que foi digitado/lido no caixa: código curto, EAN do livrinho, EAN de fábrica ou nome. */
  app.get('/api/produtos/resolver', async (req) => {
    exigir(req, 'venda.registrar');
    const { entrada } = validar(z.object({ entrada: z.string().max(60) }), req.query);
    const interpretada = interpretarEntradaCaixa(entrada);
    let linhas: LinhaProduto[] = [];
    if (interpretada.tipo === 'CODIGO_CURTO') {
      linhas = await banco.query<LinhaProduto>(`${SELECT_PRODUTO} WHERE p.ativo AND p.codigo_curto = $1`, [
        interpretada.codigo,
      ]);
    } else if (interpretada.tipo === 'EAN') {
      linhas = await banco.query<LinhaProduto>(
        `${SELECT_PRODUTO} WHERE p.ativo AND p.id IN (SELECT produto_id FROM codigo_barras WHERE codigo = $1 AND ativo)`,
        [interpretada.codigo],
      );
    } else if (interpretada.tipo === 'BUSCA') {
      linhas = await banco.query<LinhaProduto>(
        `${SELECT_PRODUTO} WHERE p.ativo AND p.nome ILIKE $1 ORDER BY p.nome LIMIT 20`,
        [`%${interpretada.termo}%`],
      );
    }
    return { interpretada, produtos: linhas.map(paraJson) };
  });

  /** Dados para imprimir o "livrinho" de códigos (RF-061). */
  app.get('/api/livrinho', async (req) => {
    exigir(req, 'consulta.catalogo');
    const linhas = await banco.query<LinhaProduto>(`${SELECT_PRODUTO} WHERE p.ativo ORDER BY c.ordem NULLS LAST, c.nome NULLS LAST, p.codigo_curto`);
    return linhas.map((l) => {
      const p = paraJson(l);
      return {
        codigoCurto: p.codigoCurto,
        eanLivrinho: p.eanLivrinho,
        nome: p.nome,
        categoria: p.categoriaNome,
        unidade: p.unidade,
        precoCentavos: p.precoCentavos,
        fotoUrl: p.fotoUrl,
      };
    });
  });

  app.get('/api/produtos/:id', async (req) => {
    exigir(req, 'consulta.catalogo');
    const { id } = validar(parametroId, req.params);
    return buscarPorId(banco, id);
  });

  app.post('/api/produtos', async (req, reply) => {
    exigir(req, 'produto.editar');
    const d = validar(produtoBase, req.body);
    const minimo = ehUnidade(d.unidade) ? validarEstoqueMinimo(d.unidade, d.estoqueMinimoMilesimos) : null;
    const id = uuidv7();
    await banco.transacao(async (tx) => {
      await tx.query(
        `INSERT INTO produto (id, codigo_curto, nome, categoria_id, unidade, preco_centavos, preco_atacado_centavos,
                              vendido_online, margem_seguranca_milesimos, descricao_site, botao_caixa, icone,
                              estoque_minimo_milesimos)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          id,
          d.codigoCurto,
          d.nome,
          d.categoriaId ?? null,
          d.unidade,
          d.precoCentavos,
          d.precoAtacadoCentavos ?? null,
          d.vendidoOnline ?? false,
          d.margemSegurancaMilesimos ?? 0,
          d.descricaoSite ?? null,
          d.botaoCaixa ?? false,
          d.icone ?? null,
          minimo,
        ],
      );
      await tx.query('INSERT INTO saldo_estoque (produto_id) VALUES ($1)', [id]);
      if (d.codigosBarras?.length) await gravarCodigos(tx, id, d.codigosBarras);
    });
    return reply.status(201).send(await buscarPorId(banco, id));
  });

  app.patch('/api/produtos/:id', async (req) => {
    const usuario = exigir(req, 'produto.editar');
    const { id } = validar(parametroId, req.params);
    const d = validar(produtoBase.partial().extend({ ativo: z.boolean().optional() }), req.body);
    await banco.transacao(async (tx) => {
      const [atual] = await tx.query<Record<string, unknown>>('SELECT * FROM produto WHERE id = $1 FOR UPDATE', [id]);
      if (!atual) throw new ErroHttp(404, 'produto não encontrado');
      // Mínimo confere com a unidade final (a nova, se mudou). Trocar para unidade inteira com mínimo quebrado = 400.
      const unidadeFinal = d.unidade ?? String(atual.unidade);
      const minimoFinal =
        d.estoqueMinimoMilesimos !== undefined
          ? d.estoqueMinimoMilesimos
          : atual.estoque_minimo_milesimos === null || atual.estoque_minimo_milesimos === undefined
            ? null
            : num(atual.estoque_minimo_milesimos);
      if (ehUnidade(unidadeFinal)) validarEstoqueMinimo(unidadeFinal, minimoFinal);
      const mapa: Record<string, string> = {
        codigoCurto: 'codigo_curto',
        nome: 'nome',
        unidade: 'unidade',
        precoCentavos: 'preco_centavos',
        precoAtacadoCentavos: 'preco_atacado_centavos',
        categoriaId: 'categoria_id',
        vendidoOnline: 'vendido_online',
        margemSegurancaMilesimos: 'margem_seguranca_milesimos',
        descricaoSite: 'descricao_site',
        botaoCaixa: 'botao_caixa',
        icone: 'icone',
        ativo: 'ativo',
        estoqueMinimoMilesimos: 'estoque_minimo_milesimos',
      };
      const sets: string[] = [];
      const params: unknown[] = [id];
      for (const [campo, coluna] of Object.entries(mapa)) {
        const valor = (d as Record<string, unknown>)[campo];
        if (valor === undefined) continue;
        params.push(valor);
        sets.push(`${coluna} = $${params.length}`);
        await registrarAlteracao(tx, id, coluna, atual[coluna] ?? null, valor, usuario.id);
      }
      if (sets.length) {
        await tx.query(
          `UPDATE produto SET ${sets.join(', ')}, versao = versao + 1, atualizado_em = now() WHERE id = $1`,
          params,
        );
      }
      if (d.codigosBarras) await gravarCodigos(tx, id, d.codigosBarras);
    });
    return buscarPorId(banco, id);
  });

  /** "Acabou o morango" (RF-068). */
  app.post('/api/produtos/:id/esgotado', async (req) => {
    const usuario = exigir(req, 'produto.marcar_esgotado');
    const { id } = validar(parametroId, req.params);
    const { esgotado } = validar(z.object({ esgotado: z.boolean() }), req.body);
    await banco.transacao(async (tx) => {
      const [atual] = await tx.query<{ esgotado_manual: boolean }>(
        'SELECT esgotado_manual FROM produto WHERE id = $1 FOR UPDATE',
        [id],
      );
      if (!atual) throw new ErroHttp(404, 'produto não encontrado');
      await tx.query('UPDATE produto SET esgotado_manual = $2, versao = versao + 1, atualizado_em = now() WHERE id = $1', [
        id,
        esgotado,
      ]);
      await registrarAlteracao(tx, id, 'esgotado_manual', atual.esgotado_manual, esgotado, usuario.id);
    });
    return buscarPorId(banco, id);
  });

  await app.register(rotasFotoProduto);
}

/**
 * Foto real do produto (migração 006). Plugin próprio para o parser de corpo binário valer SÓ aqui.
 * Trocar = nova linha em foto_produto + produto.foto_id aponta para ela; remover = foto_id NULL. Nunca apaga a foto.
 * Mexe em versao/atualizado_em e registra em log_alteracao (campo foto_id), como o PATCH.
 */
async function rotasFotoProduto(app: FastifyInstance): Promise<void> {
  const { banco } = app;

  // Qualquer tipo chega como Buffer: quem decide se é imagem são os bytes (identificarImagem), não o cabeçalho.
  // application/json continua com o parser padrão (vira objeto → recusado abaixo).
  app.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: LIMITE_FOTO_BYTES }, (_req, corpo, pronto) => {
    pronto(null, corpo);
  });

  /**
   * Corpo = bytes da imagem (Content-Type image/webp, image/jpeg ou image/png), até 2 MB.
   * `?credito=` opcional (autor · licença · fonte, para fotos de terceiros). Resposta: { fotoUrl }.
   */
  app.post('/api/produtos/:id/foto', { bodyLimit: LIMITE_FOTO_BYTES }, async (req) => {
    const usuario = exigir(req, 'produto.editar');
    const { id } = validar(parametroId, req.params);
    const { credito } = validar(z.object({ credito: z.string().trim().min(1).max(300).optional() }), req.query);
    const dados = req.body;
    if (!Buffer.isBuffer(dados) || dados.length === 0) {
      throw new ErroValorInvalido('envie a foto (WebP, JPEG ou PNG) como arquivo no corpo da requisição');
    }
    if (dados.length > LIMITE_FOTO_BYTES) throw new ErroValorInvalido('a foto passa do limite de 2 MB');
    const imagem = identificarImagem(dados);
    if (!imagem) throw new ErroValorInvalido('o arquivo não é uma imagem válida: envie uma foto WebP, JPEG ou PNG');

    const fotoId = uuidv7();
    await banco.transacao(async (tx) => {
      const [atual] = await tx.query<{ foto_id: string | null }>('SELECT foto_id FROM produto WHERE id = $1 FOR UPDATE', [id]);
      if (!atual) throw new ErroHttp(404, 'produto não encontrado');
      await tx.query(
        `INSERT INTO foto_produto (id, produto_id, tipo, dados, bytes, largura, altura, credito, criado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [fotoId, id, imagem.tipo, dados, dados.length, imagem.largura, imagem.altura, credito ?? null, usuario.id],
      );
      await tx.query('UPDATE produto SET foto_id = $2, versao = versao + 1, atualizado_em = now() WHERE id = $1', [id, fotoId]);
      await registrarAlteracao(tx, id, 'foto_id', atual.foto_id, fotoId, usuario.id);
    });
    return { fotoUrl: urlDaFoto(fotoId) };
  });

  /** Tira a foto do produto (a linha em foto_produto fica guardada). Resposta: { fotoUrl: null }. */
  app.delete('/api/produtos/:id/foto', async (req) => {
    const usuario = exigir(req, 'produto.editar');
    const { id } = validar(parametroId, req.params);
    await banco.transacao(async (tx) => {
      const [atual] = await tx.query<{ foto_id: string | null }>('SELECT foto_id FROM produto WHERE id = $1 FOR UPDATE', [id]);
      if (!atual) throw new ErroHttp(404, 'produto não encontrado');
      if (atual.foto_id === null) return;
      await tx.query('UPDATE produto SET foto_id = NULL, versao = versao + 1, atualizado_em = now() WHERE id = $1', [id]);
      await registrarAlteracao(tx, id, 'foto_id', atual.foto_id, null, usuario.id);
    });
    return { fotoUrl: null };
  });
}
