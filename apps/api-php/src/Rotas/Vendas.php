<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Dominio\Permissoes;
use Frutas\Dominio\VendasDominio as D;
use Frutas\Nucleo\App;
use Frutas\Nucleo\Banco;
use Frutas\Nucleo\ErroHttp;
use Frutas\Nucleo\ErroIntegridade;
use Frutas\Nucleo\ErrosBanco;
use Frutas\Nucleo\ErroValorInvalido;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\Resposta;
use Frutas\Nucleo\Util;
use Frutas\Nucleo\V;
use Frutas\Servicos\Estoque;
use Frutas\Servicos\Fotos;
use Frutas\Servicos\VendasSincronizacao;

/**
 * Caixa do balcão (apps/api/src/rotas/vendas.ts): catálogo offline, sincronização de vendas, lista do dia, detalhe,
 * cancelamento e devolução parcial. A sincronização fica em Servicos/VendasSincronizacao.php.
 */
final class Vendas
{
    private const SELECT_VENDA = '
      SELECT v.id, v.canal, v.status, v.sequencia, v.dispositivo_id, v.usuario_id, v.cliente_id, v.subtotal_centavos,
             v.desconto_centavos, v.total_centavos, v.troco_centavos, v.observacao, v.criada_em, v.recebida_em,
             v.cancelada_em, v.motivo_cancelamento,
             d.nome AS dispositivo_nome, u.nome AS usuario_nome, c.nome AS cliente_nome, uc.nome AS cancelada_por_nome,
             (SELECT COALESCE(SUM(dv.valor_centavos), 0) FROM devolucao_venda dv WHERE dv.venda_id = v.id) AS devolvido_centavos
             /*EXTRA*/
        FROM venda v
        JOIN usuario u ON u.id = v.usuario_id
        LEFT JOIN dispositivo d ON d.id = v.dispositivo_id
        LEFT JOIN cliente c ON c.id = v.cliente_id
        LEFT JOIN usuario uc ON uc.id = v.cancelada_por';

    public static function registrar(App $app): void
    {
        /** Pacote enxuto para o caixa guardar offline (doc 10 §10.4). `?versao=` evita baixar de novo se nada mudou. */
        $app->get('/api/caixa/catalogo', static function (Req $req) {
            $req->exigir('venda.registrar');
            $q = V::validar(V::object(['versao' => V::string()->max(64)->optional()]), $req->query);
            $linhas = $req->banco->query(
                'SELECT p.id, p.codigo_curto, p.nome, p.unidade, p.preco_centavos, p.esgotado_manual, p.botao_caixa, p.icone,
                        ' . Fotos::sql('p') . ' AS foto_url_tela, c.nome AS categoria_nome,
                        COALESCE(s.quantidade_milesimos, 0) AS saldo
                   FROM produto p
                   LEFT JOIN categoria c ON c.id = p.categoria_id
                   LEFT JOIN saldo_estoque s ON s.produto_id = p.id
                  WHERE p.ativo = 1
                  ORDER BY p.codigo_curto',
            );
            $codigos = [];
            foreach ($req->banco->query('SELECT produto_id, codigo FROM codigo_barras WHERE ativo = 1 ORDER BY codigo') as $cb) {
                $codigos[strtolower($cb['produto_id'])][] = (string) $cb['codigo'];
            }
            $produtos = [];
            foreach ($linhas as $l) {
                $unidade = (string) $l['unidade'];
                $produtos[] = [
                    'id' => $l['id'],
                    'codigoCurto' => (int) $l['codigo_curto'],
                    'eanLivrinho' => D::eanDoLivrinho((int) $l['codigo_curto']),
                    'nome' => $l['nome'],
                    'categoriaNome' => $l['categoria_nome'] ?? null,
                    'unidade' => $unidade,
                    'fracionavel' => D::ehUnidade($unidade) ? D::UNIDADES[$unidade]['fracionavel'] : false,
                    'precoCentavos' => (int) Util::num($l['preco_centavos']),
                    'codigosBarras' => $codigos[strtolower($l['id'])] ?? [],
                    'esgotado' => (bool) $l['esgotado_manual'],
                    'saldoMilesimos' => (int) Util::num($l['saldo']),
                    'botaoCaixa' => (bool) $l['botao_caixa'],
                    'icone' => $l['icone'] ?? null,
                    'fotoUrl' => Fotos::urlDaLinha($l['foto_url_tela']),
                ];
            }
            $contas = [];
            foreach (D::CONTAS_RECEBIMENTO as $codigo => $rotulo) {
                $contas[] = ['codigo' => $codigo, 'rotulo' => $rotulo];
            }
            $formas = D::FORMAS_PAGAMENTO;
            $nova = substr(hash('sha256', App::json(['produtos' => $produtos, 'contasRecebimento' => $contas, 'formasPagamento' => $formas])), 0, 16);
            if (($q['versao'] ?? null) === $nova) {
                return ['versao' => $nova, 'alterado' => false];
            }
            return [
                'versao' => $nova,
                'alterado' => true,
                'geradoEm' => Util::agoraIso(),
                'produtos' => $produtos,
                'contasRecebimento' => $contas,
                'formasPagamento' => $formas,
            ];
        });

        /** Lote de vendas do caixa (online ou offline). Idempotente: o id da venda é a chave (doc 11 §11.4). */
        $app->post('/api/vendas/sincronizar', static function (Req $req) use ($app) {
            $usuario = $req->exigir('venda.registrar');
            return VendasSincronizacao::sincronizarLote($req, $usuario, $app);
        }, ['idempotente' => true]);

        /** Vendas de um dia (fuso da loja, pela data em que ocorreram — T-REL-02) com totais por forma e maquininha. */
        $app->get('/api/vendas', static function (Req $req) {
            $req->exigir('consulta.vendas');
            $q = V::validar(V::object(['data' => V::string()->regex('/^\d{4}-\d{2}-\d{2}$/', 'use AAAA-MM-DD')]), $req->query);
            $data = $q['data'];
            $amanha = Util::somarDias($data, 1); // também recusa datas inexistentes (ErroValorInvalido → 400)
            $ini = Util::inicioDoDiaUtc($data);
            $fim = Util::inicioDoDiaUtc($amanha);
            $b = $req->banco;
            $extra = ', (SELECT COUNT(*) FROM item_venda i WHERE i.venda_id = v.id) AS quantidade_itens,
                       (SELECT GROUP_CONCAT(DISTINCT p.forma ORDER BY p.forma SEPARATOR \',\') FROM pagamento_venda p WHERE p.venda_id = v.id) AS formas';
            $linhas = $b->query(
                str_replace('/*EXTRA*/', $extra, self::SELECT_VENDA) . ' WHERE v.criada_em >= ? AND v.criada_em < ? ORDER BY v.criada_em, v.id',
                [$ini, $fim],
            );
            $pagamentos = $b->query(
                "SELECT x.forma, x.conta, SUM(x.valor) AS valor
                   FROM (SELECT p.forma AS forma, p.conta_recebimento AS conta, p.valor_centavos AS valor
                           FROM pagamento_venda p JOIN venda v ON v.id = p.venda_id
                          WHERE v.criada_em >= ? AND v.criada_em < ? AND v.status = 'CONCLUIDA'
                         UNION ALL
                         SELECT pd.forma, p.conta_recebimento, -pd.valor_centavos
                           FROM pagamento_devolucao pd
                           JOIN pagamento_venda p ON p.id = pd.pagamento_venda_id
                           JOIN devolucao_venda d ON d.id = pd.devolucao_id
                           JOIN venda v ON v.id = d.venda_id
                          WHERE d.criada_em >= ? AND d.criada_em < ? AND v.status = 'CONCLUIDA') x
                  GROUP BY x.forma, x.conta
                  ORDER BY x.forma, x.conta",
                [$ini, $fim, $ini, $fim],
            );
            $dev = $b->uma(
                "SELECT COUNT(*) AS quantidade, COALESCE(SUM(d.valor_centavos), 0) AS total
                   FROM devolucao_venda d JOIN venda v ON v.id = d.venda_id
                  WHERE d.criada_em >= ? AND d.criada_em < ? AND v.status = 'CONCLUIDA'",
                [$ini, $fim],
            );
            $devolucoes = ['quantidade' => (int) Util::num($dev['quantidade'] ?? 0), 'totalCentavos' => (int) Util::num($dev['total'] ?? 0)];
            $vendas = [];
            foreach ($linhas as $l) {
                $vendas[] = self::cabecalhoVenda($l) + [
                    'quantidadeItens' => (int) Util::num($l['quantidade_itens']),
                    'formas' => ($l['formas'] ?? '') === '' ? [] : explode(',', (string) $l['formas']),
                ];
            }
            $concluidas = array_values(array_filter($vendas, static fn ($v) => $v['status'] === 'CONCLUIDA'));
            $canceladas = array_values(array_filter($vendas, static fn ($v) => $v['status'] === 'CANCELADA'));
            $porForma = array_fill_keys(D::FORMAS_PAGAMENTO, 0);
            $porConta = [];
            foreach ($pagamentos as $p) {
                $valor = (int) Util::num($p['valor']);
                $porForma[$p['forma']] = ($porForma[$p['forma']] ?? 0) + $valor;
                $porConta[] = ['forma' => $p['forma'], 'contaRecebimento' => $p['conta'], 'valorCentavos' => $valor];
            }
            $soma = static fn (array $xs, string $k) => array_sum(array_column($xs, $k));
            return [
                'data' => $data,
                'vendas' => $vendas,
                'totais' => [
                    'quantidadeVendas' => count($concluidas),
                    'totalCentavos' => $soma($concluidas, 'totalCentavos') - $devolucoes['totalCentavos'],
                    'descontoCentavos' => $soma($concluidas, 'descontoCentavos'),
                    'trocoCentavos' => $soma($concluidas, 'trocoCentavos'),
                    'porForma' => $porForma,
                    'porConta' => $porConta,
                    'canceladas' => ['quantidade' => count($canceladas), 'totalCentavos' => $soma($canceladas, 'totalCentavos')],
                    'devolucoes' => $devolucoes,
                ],
            ];
        });

        $app->get('/api/vendas/:id', static function (Req $req) {
            $req->exigir('consulta.vendas');
            return self::buscarVenda($req->banco, strtolower($req->id()));
        });

        /**
         * Cancelamento de venda concluída (PROVISÓRIO: Q-015; hoje `venda.cancelar` = ADMIN). Não apaga: muda o status e
         * gera CANCELAMENTO_VENDA no estoque e ESTORNO_DEBITO no fiado (RN-CAN-04/05).
         */
        $app->post('/api/vendas/:id/cancelar', static function (Req $req) {
            $usuario = $req->exigir('venda.cancelar');
            $id = strtolower($req->id());
            $d = V::validar(V::object(['motivo' => V::string()->limpo()->trim()->min(3)->max(300)]), $req->corpo);
            $motivo = $d['motivo'];
            $req->banco->transacao(static function (Banco $tx) use ($id, $usuario, $motivo) {
                $v = $tx->uma('SELECT status, sequencia, dispositivo_id FROM venda WHERE id = ? FOR UPDATE', [$id]);
                if ($v === null) {
                    throw new ErroHttp(404, 'venda não encontrada');
                }
                if ($v['status'] === 'CANCELADA') {
                    throw new ErroHttp(409, 'venda já está cancelada');
                }
                // PROVISÓRIO (Q-015): com devolução parcial, cancelar devolveria de novo o que já voltou.
                if ($tx->uma('SELECT 1 AS x FROM devolucao_venda WHERE venda_id = ? LIMIT 1', [$id]) !== null) {
                    throw new ErroHttp(409, 'esta venda já teve devolução de itens; para desfazer o resto, use "Devolver itens"');
                }
                $tx->executar(
                    "UPDATE venda SET status = 'CANCELADA', cancelada_em = NOW(3), cancelada_por = ?, motivo_cancelamento = ? WHERE id = ?",
                    [$usuario['id'], $motivo, $id],
                );
                // Mesma ordem da sincronização (produto_id): sem deadlock em saldo_estoque.
                $itens = $tx->query('SELECT produto_id, quantidade_milesimos FROM item_venda WHERE venda_id = ? ORDER BY produto_id, ordem', [$id]);
                foreach ($itens as $i) {
                    Estoque::aplicarMovimentacao($tx, [
                        'produtoId' => $i['produto_id'],
                        'tipo' => 'CANCELAMENTO_VENDA',
                        'deltaMilesimos' => (int) Util::num($i['quantidade_milesimos']),
                        'motivo' => $motivo,
                        'origemTipo' => 'VENDA',
                        'origemId' => $id,
                        'usuarioId' => $usuario['id'],
                    ]);
                }
                // Estorna só o que ainda falta de cada débito (pode já ter havido estorno parcial manual no fiado).
                $debitos = $tx->query(
                    "SELECT id, cliente_id, valor_centavos FROM lancamento_fiado WHERE venda_id = ? AND tipo = 'DEBITO' ORDER BY id FOR UPDATE",
                    [$id],
                );
                foreach ($debitos as $deb) {
                    $ja = $tx->uma('SELECT COALESCE(SUM(valor_centavos), 0) AS ja FROM lancamento_fiado WHERE estorna_id = ?', [$deb['id']]);
                    $restante = (int) Util::num($deb['valor_centavos']) - (int) Util::num($ja['ja'] ?? 0);
                    if ($restante <= 0) {
                        continue;
                    }
                    $tx->executar(
                        "INSERT INTO lancamento_fiado (id, cliente_id, tipo, valor_centavos, descricao, venda_id, estorna_id, usuario_id, ocorrido_em)
                         VALUES (?, ?, 'ESTORNO_DEBITO', ?, ?, ?, ?, ?, NOW(3))",
                        [Util::uuidv7(), $deb['cliente_id'], $restante, 'Cancelamento da venda nº ' . (int) Util::num($v['sequencia']) . ": {$motivo}", $id, $deb['id'], $usuario['id']],
                    );
                }
            });
            return self::buscarVenda($req->banco, $id);
        });

        /**
         * Devolução parcial de itens de venda concluída (PROVISÓRIO: Q-015; hoje `venda.devolver` = ADMIN).
         * `id` opcional (gerado na tela): reenviar o mesmo pedido devolve o que já foi gravado (200), sem duplicar.
         */
        $app->post('/api/vendas/:id/devolucoes', static function (Req $req) {
            $usuario = $req->exigir('venda.devolver');
            $vendaId = strtolower($req->id());
            $d = V::validar(V::object([
                'id' => V::string()->uuid()->optional(),
                'motivo' => V::string()->limpo()->trim()->min(3)->max(300),
                'itens' => V::array(V::object([
                    'itemId' => V::string()->uuid(),
                    'quantidadeMilesimos' => V::number()->int()->positive()->max(\Frutas\Dominio\Tetos::MAX_MILESIMOS),
                ]))->min(1)->max(200),
            ]), $req->corpo);
            $devolucaoId = strtolower($d['id'] ?? Util::uuidv7());
            $nova = $req->banco->transacao(static function (Banco $tx) use ($vendaId, $devolucaoId, $d, $usuario) {
                $v = $tx->uma('SELECT status, sequencia, dispositivo_id, subtotal_centavos, total_centavos FROM venda WHERE id = ? FOR UPDATE', [$vendaId]);
                if ($v === null) {
                    throw new ErroHttp(404, 'venda não encontrada');
                }
                $existente = $tx->uma('SELECT venda_id FROM devolucao_venda WHERE id = ?', [$devolucaoId]);
                if ($existente !== null) {
                    if (strtolower($existente['venda_id']) !== $vendaId) {
                        throw new ErroHttp(409, 'já existe outra devolução com este id');
                    }
                    return false;
                }
                if ($v['status'] !== 'CONCLUIDA') {
                    throw new ErroHttp(409, 'venda cancelada não aceita devolução');
                }
                $itensVenda = $tx->query(
                    'SELECT i.id, i.produto_id, i.nome_snapshot, i.unidade_snapshot, i.quantidade_milesimos, i.subtotal_centavos,
                            (SELECT COALESCE(SUM(x.quantidade_milesimos), 0) FROM item_devolucao x WHERE x.item_venda_id = i.id) AS devolvido
                       FROM item_venda i WHERE i.venda_id = ? ORDER BY i.ordem',
                    [$vendaId],
                );
                $pagamentosVenda = $tx->query(
                    'SELECT p.id, p.forma, p.valor_centavos,
                            (SELECT COALESCE(SUM(x.valor_centavos), 0) FROM pagamento_devolucao x WHERE x.pagamento_venda_id = p.id) AS devolvido
                       FROM pagamento_venda p WHERE p.venda_id = ? ORDER BY p.ordem',
                    [$vendaId],
                );
                $calc = D::calcularDevolucao(
                    (int) Util::num($v['subtotal_centavos']),
                    (int) Util::num($v['total_centavos']),
                    array_map(static fn ($i) => [
                        'itemId' => strtolower($i['id']),
                        'nome' => $i['nome_snapshot'],
                        'unidade' => $i['unidade_snapshot'],
                        'quantidadeMilesimos' => (int) Util::num($i['quantidade_milesimos']),
                        'subtotalCentavos' => (int) Util::num($i['subtotal_centavos']),
                        'devolvidoMilesimos' => (int) Util::num($i['devolvido']),
                    ], $itensVenda),
                    array_map(static fn ($p) => [
                        'pagamentoId' => $p['id'],
                        'forma' => $p['forma'],
                        'valorCentavos' => (int) Util::num($p['valor_centavos']),
                        'devolvidoCentavos' => (int) Util::num($p['devolvido']),
                    ], $pagamentosVenda),
                    array_map(static fn ($i) => ['itemId' => strtolower($i['itemId']), 'quantidadeMilesimos' => $i['quantidadeMilesimos']], $d['itens']),
                );

                $dinheiro = 0;
                $fiado = 0;
                foreach ($calc['pagamentos'] as $p) {
                    if ($p['forma'] === 'DINHEIRO') {
                        $dinheiro += $p['valorCentavos'];
                    } elseif ($p['forma'] === 'FIADO') {
                        $fiado += $p['valorCentavos'];
                    }
                }
                $sessaoId = null;
                if ($dinheiro > 0) {
                    $s = $tx->uma('SELECT id FROM sessao_caixa WHERE dispositivo_id = ? AND fechada_em IS NULL FOR UPDATE', [$v['dispositivo_id']]);
                    $sessaoId = $s['id'] ?? null;
                }

                $tx->executar(
                    'INSERT INTO devolucao_venda (id, venda_id, motivo, valor_centavos, usuario_id, sessao_caixa_id) VALUES (?, ?, ?, ?, ?, ?)',
                    [$devolucaoId, $vendaId, $d['motivo'], $calc['valorCentavos'], $usuario['id'], $sessaoId],
                );
                $porItem = [];
                foreach ($itensVenda as $i) {
                    $porItem[strtolower($i['id'])] = $i;
                }
                foreach ($calc['itens'] as $i) {
                    $tx->executar(
                        'INSERT INTO item_devolucao (id, devolucao_id, item_venda_id, produto_id, quantidade_milesimos, valor_bruto_centavos)
                         VALUES (?, ?, ?, ?, ?, ?)',
                        [Util::uuidv7(), $devolucaoId, $i['itemId'], $porItem[$i['itemId']]['produto_id'], $i['quantidadeMilesimos'], $i['valorBrutoCentavos']],
                    );
                }
                foreach ($calc['pagamentos'] as $p) {
                    $tx->executar(
                        'INSERT INTO pagamento_devolucao (id, devolucao_id, pagamento_venda_id, forma, valor_centavos) VALUES (?, ?, ?, ?, ?)',
                        [Util::uuidv7(), $devolucaoId, $p['pagamentoId'], $p['forma'], $p['valorCentavos']],
                    );
                }

                // Estoque volta (mesma ordem por produto_id das outras rotas: sem deadlock).
                $voltas = array_map(static fn ($i) => ['produtoId' => strtolower($porItem[$i['itemId']]['produto_id']), 'q' => $i['quantidadeMilesimos']], $calc['itens']);
                usort($voltas, static fn ($a, $b) => strcmp($a['produtoId'], $b['produtoId']));
                foreach ($voltas as $x) {
                    Estoque::aplicarMovimentacao($tx, [
                        'produtoId' => $x['produtoId'],
                        'tipo' => 'DEVOLUCAO',
                        'deltaMilesimos' => $x['q'],
                        'motivo' => $d['motivo'],
                        'origemTipo' => 'DEVOLUCAO',
                        'origemId' => $devolucaoId,
                        'usuarioId' => $usuario['id'],
                    ]);
                }

                // Parte do fiado: estorna o débito da venda (só o que ainda resta dele).
                if ($fiado > 0) {
                    $debitos = $tx->query(
                        "SELECT id, cliente_id, valor_centavos FROM lancamento_fiado WHERE venda_id = ? AND tipo = 'DEBITO' ORDER BY id FOR UPDATE",
                        [$vendaId],
                    );
                    foreach ($debitos as $deb) {
                        if ($fiado <= 0) {
                            break;
                        }
                        $ja = $tx->uma('SELECT COALESCE(SUM(valor_centavos), 0) AS ja FROM lancamento_fiado WHERE estorna_id = ?', [$deb['id']]);
                        $valor = min($fiado, (int) Util::num($deb['valor_centavos']) - (int) Util::num($ja['ja'] ?? 0));
                        if ($valor <= 0) {
                            continue;
                        }
                        $tx->executar(
                            "INSERT INTO lancamento_fiado (id, cliente_id, tipo, valor_centavos, descricao, venda_id, estorna_id, usuario_id, ocorrido_em)
                             VALUES (?, ?, 'ESTORNO_DEBITO', ?, ?, ?, ?, ?, NOW(3))",
                            [Util::uuidv7(), $deb['cliente_id'], $valor, 'Devolução na venda nº ' . (int) Util::num($v['sequencia']) . ": {$d['motivo']}", $vendaId, $deb['id'], $usuario['id']],
                        );
                        $fiado -= $valor;
                    }
                    if ($fiado > 0 && count($debitos) > 0) {
                        throw new ErroHttp(409, 'o débito desta venda no fiado já foi estornado; confira o extrato do cliente antes de devolver');
                    }
                }
                return true;
            });
            return Resposta::json(self::buscarVenda($req->banco, $vendaId), $nova ? 201 : 200);
        });
    }

    private static function cabecalhoVenda(array $l): array
    {
        return [
            'id' => $l['id'],
            'canal' => $l['canal'],
            'status' => $l['status'],
            'sequencia' => (int) Util::num($l['sequencia']),
            'dispositivoId' => $l['dispositivo_id'],
            'dispositivoNome' => $l['dispositivo_nome'],
            'usuarioId' => $l['usuario_id'],
            'usuarioNome' => $l['usuario_nome'],
            'clienteId' => $l['cliente_id'],
            'clienteNome' => $l['cliente_nome'],
            'subtotalCentavos' => (int) Util::num($l['subtotal_centavos']),
            'descontoCentavos' => (int) Util::num($l['desconto_centavos']),
            'totalCentavos' => (int) Util::num($l['total_centavos']),
            'trocoCentavos' => (int) Util::num($l['troco_centavos']),
            'observacao' => $l['observacao'],
            'criadaEm' => $l['criada_em'],
            'recebidaEm' => $l['recebida_em'],
            'canceladaEm' => $l['cancelada_em'],
            'canceladaPorNome' => $l['cancelada_por_nome'],
            'motivoCancelamento' => $l['motivo_cancelamento'],
            /** Soma das devoluções parciais desta venda (Q-015); o total da venda não muda. */
            'devolvidoCentavos' => (int) Util::num($l['devolvido_centavos']),
        ];
    }

    public static function buscarVenda(Banco $db, string $id): array
    {
        $l = $db->uma(str_replace('/*EXTRA*/', '', self::SELECT_VENDA) . ' WHERE v.id = ?', [$id]);
        if ($l === null) {
            throw new ErroHttp(404, 'venda não encontrada');
        }
        $itens = $db->query(
            'SELECT i.*, (SELECT COALESCE(SUM(x.quantidade_milesimos), 0) FROM item_devolucao x WHERE x.item_venda_id = i.id) AS devolvido
               FROM item_venda i WHERE i.venda_id = ? ORDER BY i.ordem',
            [$id],
        );
        $pagamentos = $db->query('SELECT * FROM pagamento_venda WHERE venda_id = ? ORDER BY ordem', [$id]);
        $devolucoes = $db->query(
            'SELECT d.id, d.motivo, d.valor_centavos, u.nome AS usuario_nome, d.criada_em
               FROM devolucao_venda d JOIN usuario u ON u.id = d.usuario_id
              WHERE d.venda_id = ? ORDER BY d.criada_em, d.id',
            [$id],
        );
        $itensDev = $db->query(
            'SELECT x.devolucao_id, x.item_venda_id, i.nome_snapshot AS nome, i.unidade_snapshot AS unidade, x.quantidade_milesimos
               FROM item_devolucao x JOIN item_venda i ON i.id = x.item_venda_id JOIN devolucao_venda d ON d.id = x.devolucao_id
              WHERE d.venda_id = ? ORDER BY i.ordem',
            [$id],
        );
        $pagsDev = $db->query(
            'SELECT p.devolucao_id, p.forma, p.valor_centavos
               FROM pagamento_devolucao p JOIN devolucao_venda d ON d.id = p.devolucao_id
               JOIN pagamento_venda pv ON pv.id = p.pagamento_venda_id
              WHERE d.venda_id = ? ORDER BY p.devolucao_id, pv.ordem, p.id',
            [$id],
        );
        $r = self::cabecalhoVenda($l);
        $r['itens'] = array_map(static fn ($i) => [
            'id' => $i['id'],
            /** Quanto deste item já foi devolvido (Q-015). */
            'devolvidoMilesimos' => (int) Util::num($i['devolvido']),
            'produtoId' => $i['produto_id'],
            'nome' => $i['nome_snapshot'],
            'unidade' => $i['unidade_snapshot'],
            'codigoCurto' => $i['codigo_curto_snapshot'] === null ? null : (int) $i['codigo_curto_snapshot'],
            'quantidadeMilesimos' => (int) Util::num($i['quantidade_milesimos']),
            'precoUnitarioCentavos' => (int) Util::num($i['preco_unitario_centavos']),
            'precoCadastroCentavos' => $i['preco_cadastro_centavos'] === null ? null : (int) Util::num($i['preco_cadastro_centavos']),
            'subtotalCentavos' => (int) Util::num($i['subtotal_centavos']),
            'codigoLido' => $i['codigo_lido'],
            'origemPeso' => $i['origem_peso'],
        ], $itens);
        $r['pagamentos'] = array_map(static fn ($p) => [
            'forma' => $p['forma'],
            'valorCentavos' => (int) Util::num($p['valor_centavos']),
            'recebidoCentavos' => $p['recebido_centavos'] === null ? null : (int) Util::num($p['recebido_centavos']),
            'contaRecebimento' => $p['conta_recebimento'],
        ], $pagamentos);
        /** Devoluções parciais (Q-015), da mais antiga para a mais nova. */
        $r['devolucoes'] = array_map(static fn ($d) => [
            'id' => $d['id'],
            'motivo' => $d['motivo'],
            'valorCentavos' => (int) Util::num($d['valor_centavos']),
            'usuarioNome' => $d['usuario_nome'],
            'criadaEm' => $d['criada_em'],
            'itens' => array_values(array_map(
                static fn ($x) => ['itemId' => $x['item_venda_id'], 'nome' => $x['nome'], 'unidade' => $x['unidade'], 'quantidadeMilesimos' => (int) Util::num($x['quantidade_milesimos'])],
                array_filter($itensDev, static fn ($x) => $x['devolucao_id'] === $d['id']),
            )),
            'pagamentos' => array_values(array_map(
                static fn ($p) => ['forma' => $p['forma'], 'valorCentavos' => (int) Util::num($p['valor_centavos'])],
                array_filter($pagsDev, static fn ($p) => $p['devolucao_id'] === $d['id']),
            )),
        ], $devolucoes);
        return $r;
    }
}
