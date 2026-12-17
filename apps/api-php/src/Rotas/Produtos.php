<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Dominio\ProdutosDominio as D;
use Frutas\Nucleo\App;
use Frutas\Nucleo\Banco;
use Frutas\Nucleo\ErroHttp;
use Frutas\Nucleo\ErroValorInvalido;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\Resposta;
use Frutas\Nucleo\Util;
use Frutas\Nucleo\V;
use Frutas\Servicos\Fotos;

/** Produtos, categorias, livrinho e foto do produto (apps/api/src/rotas/produtos.ts). */
final class Produtos
{
    /** Campos do produto (produtoBase do TS). $opcional = .partial() do PATCH. */
    private static function schemaProduto(bool $parcial): V
    {
        $centavos = static fn () => V::number()->int()->min(0)->max(100_000_000_00);
        $op = static fn (V $v) => $parcial ? $v->optional() : $v;
        $forma = [
            'codigoCurto' => $op(V::number()->int()->min(1)->max(99_999)),
            'nome' => $op(V::string()->limpo()->trim()->min(1)->max(120)->regex('/[\p{L}\p{N}]/u', 'o nome precisa ter letras ou números')),
            'unidade' => $op(V::string()->refine([D::class, 'ehUnidade'], 'unidade deve ser uma de: ' . implode(', ', array_keys(D::UNIDADES)))),
            'precoCentavos' => $op($centavos()),
            'precoAtacadoCentavos' => $centavos()->nullable()->optional(),
            'categoriaId' => V::string()->uuid()->transform(static fn ($v) => strtolower($v))->nullable()->optional(),
            'vendidoOnline' => V::boolean()->optional(),
            'margemSegurancaMilesimos' => V::number()->int()->min(0)->max(1_000_000_000)->optional(),
            'descricaoSite' => V::string()->limpo(true)->trim()->max(1000)->nullable()->optional(),
            'codigosBarras' => V::array(V::string()->refine([D::class, 'eanValido'], 'código de barras inválido (EAN-8 ou EAN-13)'))->max(10)->optional(),
            'botaoCaixa' => V::boolean()->optional(),
            'icone' => V::string()->refine([D::class, 'iconeCaixaValido'], 'ícone deve ser um emoji curto (1 a ' . D::ICONE_CAIXA_MAX . ' caracteres)')->nullable()->optional(),
            'estoqueMinimoMilesimos' => V::number()->int()->min(0)->max(1_000_000_000)->nullable()->optional(),
        ];
        if ($parcial) {
            $forma['ativo'] = V::boolean()->optional();
        }
        return V::object($forma);
    }

    private static function sqlProduto(): string
    {
        return 'SELECT p.id, p.codigo_curto, p.nome, p.categoria_id, c.nome AS categoria_nome, p.unidade,
                   p.preco_centavos, p.preco_atacado_centavos, p.ativo, p.vendido_online, p.esgotado_manual,
                   p.margem_seguranca_milesimos, p.descricao_site, p.botao_caixa, p.icone, p.versao, p.atualizado_em,
                   p.estoque_minimo_milesimos,
                   ' . Fotos::sql('p') . ' AS foto_url_tela,
                   COALESCE(s.quantidade_milesimos, 0) AS saldo, COALESCE(s.reservado_milesimos, 0) AS reservado,
                   (SELECT GROUP_CONCAT(cb.codigo ORDER BY cb.codigo SEPARATOR \',\') FROM codigo_barras cb
                     WHERE cb.produto_id = p.id AND cb.ativo = 1) AS codigos
              FROM produto p
              LEFT JOIN categoria c ON c.id = p.categoria_id
              LEFT JOIN saldo_estoque s ON s.produto_id = p.id';
    }

    private static function paraJson(array $l): array
    {
        $saldo = (int) Util::num($l['saldo']);
        $reservado = (int) Util::num($l['reservado']);
        $margem = (int) Util::num($l['margem_seguranca_milesimos']);
        $minimo = $l['estoque_minimo_milesimos'] === null ? null : (int) Util::num($l['estoque_minimo_milesimos']);
        $ativo = (bool) $l['ativo'];
        $online = (bool) $l['vendido_online'];
        $esgotado = (bool) $l['esgotado_manual'];
        $codigoCurto = (int) $l['codigo_curto'];
        return [
            'id' => $l['id'],
            'codigoCurto' => $codigoCurto,
            'eanLivrinho' => D::eanDoLivrinho($codigoCurto),
            'nome' => $l['nome'],
            'categoriaId' => $l['categoria_id'],
            'categoriaNome' => $l['categoria_nome'],
            'unidade' => $l['unidade'],
            'precoCentavos' => (int) Util::num($l['preco_centavos']),
            'precoAtacadoCentavos' => $l['preco_atacado_centavos'] === null ? null : (int) Util::num($l['preco_atacado_centavos']),
            'ativo' => $ativo,
            'vendidoOnline' => $online,
            'esgotadoManual' => $esgotado,
            'margemSegurancaMilesimos' => $margem,
            'descricaoSite' => $l['descricao_site'],
            'codigosBarras' => ($l['codigos'] ?? '') === '' ? [] : explode(',', (string) $l['codigos']),
            'botaoCaixa' => (bool) $l['botao_caixa'],
            'icone' => $l['icone'],
            'fotoUrl' => Fotos::urlDaLinha($l['foto_url_tela']),
            'versao' => (int) $l['versao'],
            'saldoMilesimos' => $saldo,
            'reservadoMilesimos' => $reservado,
            'site' => D::situacaoNoSite($saldo, $reservado, $margem, $esgotado, $online && $ativo),
            'atualizadoEm' => $l['atualizado_em'],
            'estoqueMinimoMilesimos' => $minimo,
            'abaixoDoMinimo' => D::abaixoDoMinimo($saldo, $minimo),
        ];
    }

    private static function buscarPorId(Banco $db, string $id): array
    {
        $l = $db->uma(self::sqlProduto() . ' WHERE p.id = ?', [$id]);
        if ($l === null) {
            throw new ErroHttp(404, 'produto não encontrado');
        }
        return self::paraJson($l);
    }

    /** String() do JS: bool → 'true'/'false'. */
    private static function textoJs(mixed $v): ?string
    {
        if ($v === null) {
            return null;
        }
        if (is_bool($v)) {
            return $v ? 'true' : 'false';
        }
        return (string) $v;
    }

    private static function registrarAlteracao(Banco $db, string $entidadeId, string $campo, mixed $anterior, mixed $novo, string $usuarioId): void
    {
        $a = self::textoJs($anterior);
        $n = self::textoJs($novo);
        if (($a ?? 'null') === ($n ?? 'null')) {
            return;
        }
        $db->executar(
            "INSERT INTO log_alteracao (id, entidade, entidade_id, campo, valor_anterior, valor_novo, usuario_id)
             VALUES (?, 'produto', ?, ?, ?, ?, ?)",
            [Util::uuidv7(), $entidadeId, $campo, $a, $n, $usuarioId],
        );
    }

    /** @param list<string> $codigos */
    private static function gravarCodigos(Banco $db, string $produtoId, array $codigos): void
    {
        $db->executar('UPDATE codigo_barras SET ativo = 0 WHERE produto_id = ? AND ativo = 1', [$produtoId]);
        foreach (array_unique($codigos) as $codigo) {
            $db->executar(
                'INSERT INTO codigo_barras (id, produto_id, codigo, tipo) VALUES (?, ?, ?, ?)',
                [Util::uuidv7(), $produtoId, $codigo, strlen($codigo) === 8 ? 'EAN8' : 'EAN13'],
            );
        }
    }

    public static function registrar(App $app): void
    {
        $app->get('/api/categorias', static function (Req $req) {
            $req->exigir('consulta.catalogo');
            return $req->banco->query('SELECT id, nome, ordem FROM categoria ORDER BY ordem, nome');
        });

        $app->post('/api/categorias', static function (Req $req) {
            $req->exigir('produto.editar');
            $d = V::validar(V::object([
                'nome' => V::string()->limpo()->trim()->min(1)->max(60)->regex('/[\p{L}\p{N}]/u', 'o nome precisa ter letras ou números'),
                'ordem' => V::number()->int()->optional(),
            ]), $req->corpo);
            $id = Util::uuidv7();
            $req->banco->executar('INSERT INTO categoria (id, nome, ordem) VALUES (?, ?, ?)', [$id, $d['nome'], $d['ordem'] ?? 0]);
            return Resposta::json(['id' => $id], 201);
        });

        $app->get('/api/produtos', static function (Req $req) {
            $req->exigir('consulta.catalogo');
            $q = V::validar(V::object([
                'busca' => V::string()->trim()->max(60)->optional(),
                'incluirInativos' => V::enum(['true', 'false'])->optional(),
            ]), $req->query);
            $filtros = [];
            $params = [];
            if (($q['incluirInativos'] ?? null) !== 'true') {
                $filtros[] = 'p.ativo = 1';
            }
            if (($q['busca'] ?? '') !== '') {
                // % e _ digitados valem como texto, não como curinga (injecao-06).
                $params[] = '%' . Util::semCuringas($q['busca']) . '%';
                $filtros[] = "p.nome LIKE ? ESCAPE '!'";
            }
            $where = $filtros ? 'WHERE ' . implode(' AND ', $filtros) : '';
            $linhas = $req->banco->query(self::sqlProduto() . " {$where} ORDER BY p.codigo_curto", $params);
            return array_map([self::class, 'paraJson'], $linhas);
        });

        /** Resolve o que foi digitado/lido no caixa: código curto, EAN do livrinho, EAN de fábrica ou nome. */
        $app->get('/api/produtos/resolver', static function (Req $req) {
            $req->exigir('venda.registrar');
            $q = V::validar(V::object(['entrada' => V::string()->max(60)]), $req->query);
            $i = D::interpretarEntradaCaixa($q['entrada']);
            $linhas = [];
            if ($i['tipo'] === 'CODIGO_CURTO') {
                $linhas = $req->banco->query(self::sqlProduto() . ' WHERE p.ativo = 1 AND p.codigo_curto = ?', [$i['codigo']]);
            } elseif ($i['tipo'] === 'EAN') {
                $linhas = $req->banco->query(
                    self::sqlProduto() . ' WHERE p.ativo = 1 AND p.id IN (SELECT produto_id FROM codigo_barras WHERE codigo = ? AND ativo = 1)',
                    [$i['codigo']],
                );
            } elseif ($i['tipo'] === 'BUSCA') {
                $linhas = $req->banco->query(self::sqlProduto() . " WHERE p.ativo = 1 AND p.nome LIKE ? ESCAPE '!' ORDER BY p.nome LIMIT 20", ['%' . Util::semCuringas($i['termo']) . '%']);
            }
            return ['interpretada' => $i, 'produtos' => array_map([self::class, 'paraJson'], $linhas)];
        });

        /** Dados para imprimir o "livrinho" de códigos (RF-061). */
        $app->get('/api/livrinho', static function (Req $req) {
            $req->exigir('consulta.catalogo');
            $linhas = $req->banco->query(self::sqlProduto()
                . ' WHERE p.ativo = 1 ORDER BY c.ordem IS NULL, c.ordem, c.nome IS NULL, c.nome, p.codigo_curto');
            return array_map(static function (array $l) {
                $p = self::paraJson($l);
                return [
                    'codigoCurto' => $p['codigoCurto'],
                    'eanLivrinho' => $p['eanLivrinho'],
                    'nome' => $p['nome'],
                    'categoria' => $p['categoriaNome'],
                    'unidade' => $p['unidade'],
                    'precoCentavos' => $p['precoCentavos'],
                    'fotoUrl' => $p['fotoUrl'],
                ];
            }, $linhas);
        });

        $app->get('/api/produtos/:id', static function (Req $req) {
            $req->exigir('consulta.catalogo');
            return self::buscarPorId($req->banco, strtolower($req->id()));
        });

        $app->post('/api/produtos', static function (Req $req) {
            $req->exigir('produto.editar');
            $d = V::validar(self::schemaProduto(false), $req->corpo);
            $minimo = D::validarEstoqueMinimo($d['unidade'], $d['estoqueMinimoMilesimos'] ?? null);
            $id = Util::uuidv7();
            $req->banco->transacao(static function (Banco $tx) use ($id, $d, $minimo) {
                $tx->executar(
                    'INSERT INTO produto (id, codigo_curto, nome, categoria_id, unidade, preco_centavos, preco_atacado_centavos,
                                          vendido_online, margem_seguranca_milesimos, descricao_site, botao_caixa, icone,
                                          estoque_minimo_milesimos)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    [
                        $id, $d['codigoCurto'], $d['nome'], $d['categoriaId'] ?? null, $d['unidade'], $d['precoCentavos'],
                        $d['precoAtacadoCentavos'] ?? null, $d['vendidoOnline'] ?? false, $d['margemSegurancaMilesimos'] ?? 0,
                        $d['descricaoSite'] ?? null, $d['botaoCaixa'] ?? false, $d['icone'] ?? null, $minimo,
                    ],
                );
                $tx->executar('INSERT INTO saldo_estoque (produto_id) VALUES (?)', [$id]);
                if (!empty($d['codigosBarras'])) {
                    self::gravarCodigos($tx, $id, $d['codigosBarras']);
                }
            });
            return Resposta::json(self::buscarPorId($req->banco, $id), 201);
        });

        $app->patch('/api/produtos/:id', static function (Req $req) {
            $usuario = $req->exigir('produto.editar');
            $id = strtolower($req->id());
            $d = V::validar(self::schemaProduto(true), $req->corpo);
            $req->banco->transacao(static function (Banco $tx) use ($id, $d, $usuario) {
                $atual = $tx->uma('SELECT * FROM produto WHERE id = ? FOR UPDATE', [$id]);
                if ($atual === null) {
                    throw new ErroHttp(404, 'produto não encontrado');
                }
                // Mínimo confere com a unidade final (a nova, se mudou). Trocar para unidade inteira com mínimo quebrado = 400.
                $unidadeFinal = $d['unidade'] ?? (string) $atual['unidade'];
                $minimoFinal = array_key_exists('estoqueMinimoMilesimos', $d)
                    ? $d['estoqueMinimoMilesimos']
                    : ($atual['estoque_minimo_milesimos'] === null ? null : (int) Util::num($atual['estoque_minimo_milesimos']));
                if (D::ehUnidade($unidadeFinal)) {
                    D::validarEstoqueMinimo($unidadeFinal, $minimoFinal);
                }
                // Lista fixa (whitelist) campo → coluna: só estes nomes entram no SQL.
                $mapa = [
                    'codigoCurto' => 'codigo_curto',
                    'nome' => 'nome',
                    'unidade' => 'unidade',
                    'precoCentavos' => 'preco_centavos',
                    'precoAtacadoCentavos' => 'preco_atacado_centavos',
                    'categoriaId' => 'categoria_id',
                    'vendidoOnline' => 'vendido_online',
                    'margemSegurancaMilesimos' => 'margem_seguranca_milesimos',
                    'descricaoSite' => 'descricao_site',
                    'botaoCaixa' => 'botao_caixa',
                    'icone' => 'icone',
                    'ativo' => 'ativo',
                    'estoqueMinimoMilesimos' => 'estoque_minimo_milesimos',
                ];
                $sets = [];
                $params = [];
                foreach ($mapa as $campo => $coluna) {
                    if (!array_key_exists($campo, $d)) {
                        continue;
                    }
                    $valor = $d[$campo];
                    $params[] = $valor;
                    $sets[] = "{$coluna} = ?";
                    self::registrarAlteracao($tx, $id, $coluna, $atual[$coluna] ?? null, $valor, $usuario['id']);
                }
                if ($sets) {
                    $params[] = $id;
                    $tx->executar('UPDATE produto SET ' . implode(', ', $sets) . ', versao = versao + 1, atualizado_em = NOW(3) WHERE id = ?', $params);
                }
                if (array_key_exists('codigosBarras', $d)) {
                    self::gravarCodigos($tx, $id, $d['codigosBarras']);
                }
            });
            return self::buscarPorId($req->banco, $id);
        });

        /** "Acabou o morango" (RF-068). */
        $app->post('/api/produtos/:id/esgotado', static function (Req $req) {
            $usuario = $req->exigir('produto.marcar_esgotado');
            $id = strtolower($req->id());
            $d = V::validar(V::object(['esgotado' => V::boolean()]), $req->corpo);
            $req->banco->transacao(static function (Banco $tx) use ($id, $d, $usuario) {
                $atual = $tx->uma('SELECT esgotado_manual FROM produto WHERE id = ? FOR UPDATE', [$id]);
                if ($atual === null) {
                    throw new ErroHttp(404, 'produto não encontrado');
                }
                $tx->executar('UPDATE produto SET esgotado_manual = ?, versao = versao + 1, atualizado_em = NOW(3) WHERE id = ?', [$d['esgotado'], $id]);
                self::registrarAlteracao($tx, $id, 'esgotado_manual', (bool) $atual['esgotado_manual'], $d['esgotado'], $usuario['id']);
            });
            return self::buscarPorId($req->banco, $id);
        });

        // ------------------------------------------------------------ foto do produto (migração 006)

        /**
         * Corpo = bytes da imagem (WebP, JPEG ou PNG), até 2 MB. Quem decide se é imagem são os bytes, não o cabeçalho.
         * `?credito=` opcional. Resposta: { fotoUrl }. Trocar = nova linha em foto_produto (nunca apaga a foto).
         */
        $app->post('/api/produtos/:id/foto', static function (Req $req) {
            $usuario = $req->exigir('produto.editar');
            $id = strtolower($req->id());
            $q = V::validar(V::object(['credito' => V::string()->trim()->min(1)->max(300)->optional()]), $req->query);
            $tipo = strtolower($req->cabecalho('content-type') ?? '');
            // JSON (ou corpo sem tipo) chega decodificado: não é foto. Os demais tipos chegam crus.
            $dados = ($tipo === '' || str_contains($tipo, 'json')) ? '' : $req->corpoCru;
            if ($dados === '') {
                throw new ErroValorInvalido('envie a foto (WebP, JPEG ou PNG) como arquivo no corpo da requisição');
            }
            if (strlen($dados) > Fotos::LIMITE_BYTES) {
                throw new ErroValorInvalido('a foto passa do limite de 2 MB');
            }
            $imagem = Fotos::identificar($dados);
            if ($imagem === null) {
                throw new ErroValorInvalido('o arquivo não é uma imagem válida: envie uma foto WebP, JPEG ou PNG');
            }
            $fotoId = Util::uuidv7();
            $req->banco->transacao(static function (Banco $tx) use ($id, $fotoId, $dados, $imagem, $q, $usuario) {
                $atual = $tx->uma('SELECT foto_id FROM produto WHERE id = ? FOR UPDATE', [$id]);
                if ($atual === null) {
                    throw new ErroHttp(404, 'produto não encontrado');
                }
                // Bytes como LOB (binário): não passam pela conversão de charset da conexão.
                $st = $tx->pdo->prepare(
                    'INSERT INTO foto_produto (id, produto_id, tipo, dados, bytes, largura, altura, credito, criado_por)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                );
                $st->bindValue(1, $fotoId);
                $st->bindValue(2, $id);
                $st->bindValue(3, $imagem['tipo']);
                $st->bindValue(4, $dados, \PDO::PARAM_LOB);
                $st->bindValue(5, strlen($dados), \PDO::PARAM_INT);
                $st->bindValue(6, $imagem['largura'], $imagem['largura'] === null ? \PDO::PARAM_NULL : \PDO::PARAM_INT);
                $st->bindValue(7, $imagem['altura'], $imagem['altura'] === null ? \PDO::PARAM_NULL : \PDO::PARAM_INT);
                $st->bindValue(8, $q['credito'] ?? null, isset($q['credito']) ? \PDO::PARAM_STR : \PDO::PARAM_NULL);
                $st->bindValue(9, $usuario['id']);
                $st->execute();
                $tx->executar('UPDATE produto SET foto_id = ?, versao = versao + 1, atualizado_em = NOW(3) WHERE id = ?', [$fotoId, $id]);
                self::registrarAlteracao($tx, $id, 'foto_id', $atual['foto_id'], $fotoId, $usuario['id']);
            });
            return ['fotoUrl' => Fotos::url($fotoId)];
        }, ['limiteCorpo' => Fotos::LIMITE_BYTES, 'corpoBruto' => true]);

        /** Tira a foto do produto (a linha em foto_produto fica guardada). Resposta: { fotoUrl: null }. */
        $app->delete('/api/produtos/:id/foto', static function (Req $req) {
            $usuario = $req->exigir('produto.editar');
            $id = strtolower($req->id());
            $req->banco->transacao(static function (Banco $tx) use ($id, $usuario) {
                $atual = $tx->uma('SELECT foto_id FROM produto WHERE id = ? FOR UPDATE', [$id]);
                if ($atual === null) {
                    throw new ErroHttp(404, 'produto não encontrado');
                }
                if ($atual['foto_id'] === null) {
                    return;
                }
                $tx->executar('UPDATE produto SET foto_id = NULL, versao = versao + 1, atualizado_em = NOW(3) WHERE id = ?', [$id]);
                self::registrarAlteracao($tx, $id, 'foto_id', $atual['foto_id'], null, $usuario['id']);
            });
            return ['fotoUrl' => null];
        });
    }
}
