<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Dominio\DespesasDominio;
use Frutas\Dominio\RelatoriosDominio as D;
use Frutas\Nucleo\App;
use Frutas\Nucleo\Banco;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\Resposta;
use Frutas\Nucleo\Util;
use Frutas\Nucleo\V;

/**
 * Relatórios de vendas (apps/api/src/rotas/relatorios.ts; bloco 6 da Fase 1; doc 22). Só leitura; `consulta.relatorios`.
 * Canais (PROVISÓRIO, Q-024/Q-025): BALCÃO = venda CONCLUÍDA (criada_em); ATACADO = DÉBITO do fiado sem venda, menos
 * estornos; SITE = pedido_online pago e não cancelado (pago_em). Datas no fuso da loja (UTC-3 fixo).
 */
final class Relatorios
{
    private const STATUS_SITE_PAGO = "('PAGO','SEPARANDO','A_CAMINHO','PRONTO_RETIRADA','ENTREGUE')";
    private const CANAL_DA_VENDA = ['BALCAO' => 'BALCAO', 'ATACADO' => 'ATACADO', 'ONLINE' => 'SITE'];

    /** Cópia privada de SQL_SALDO (rotas/fiado.ts). */
    private const SQL_SALDO = "SUM(CASE WHEN l.tipo IN ('PAGAMENTO','ESTORNO_DEBITO') THEN -l.valor_centavos ELSE l.valor_centavos END)";

    /** Filtro de instante no período: $1 = início do 1º dia (UTC), $2 = início do dia seguinte ao último (UTC). */
    private static function noPeriodo(string $coluna): string
    {
        return "{$coluna} >= \$1 AND {$coluna} < \$2";
    }

    private static function diaLocal(string $coluna): string
    {
        return "DATE_FORMAT(CONVERT_TZ({$coluna}, '+00:00', '-03:00'), '%Y-%m-%d')";
    }

    /** @return array{0:string,1:string} */
    private static function params(array $p): array
    {
        return [Util::inicioDoDiaUtc($p['de']), Util::inicioDoDiaUtc(Util::somarDias($p['ate'], 1))];
    }

    private static function canal(mixed $c): string
    {
        return self::CANAL_DA_VENDA[(string) $c] ?? 'BALCAO';
    }

    /** Valor do banco como int limitado (D::limitar): soma gigante satura em vez de virar 500 (injecao-02-bypass). */
    private static function i(mixed $v): int
    {
        return D::limitar($v);
    }

    private static function data(): V
    {
        return V::string()->regex('/^\d{4}-\d{2}-\d{2}$/', 'use AAAA-MM-DD');
    }

    /** z.coerce.number(): texto da query vira número antes de validar. */
    private static function coagir(array $q, string $k): array
    {
        if (array_key_exists($k, $q) && is_string($q[$k])) {
            $t = trim($q[$k]);
            if ($t === '') {
                $q[$k] = 0;
            } elseif (is_numeric($t)) {
                $q[$k] = $t + 0;
            }
        }
        return $q;
    }

    private static function lerPeriodo(mixed $query): array
    {
        return Despesas::lerPeriodo($query);
    }

    private static function sqlEntregasAtacado(): string
    {
        return "SELECT l.ocorrido_em,
                       l.valor_centavos - COALESCE((SELECT SUM(e.valor_centavos) FROM lancamento_fiado e
                                                     WHERE e.estorna_id = l.id AND e.tipo = 'ESTORNO_DEBITO'), 0) AS liquido
                  FROM lancamento_fiado l
                 WHERE l.tipo = 'DEBITO' AND l.venda_id IS NULL AND " . self::noPeriodo('l.ocorrido_em');
    }

    /** @return list<array{data:string,canal:string,quantidade:int,totalCentavos:int}> */
    private static function vendasPorDia(Banco $db, array $p): array
    {
        $sp = self::STATUS_SITE_PAGO;
        $linhas = $db->query(
            'SELECT ' . self::diaLocal('v.criada_em') . " AS dia, v.canal AS canal, COUNT(*) AS quantidade, SUM(v.total_centavos) AS total
               FROM venda v
              WHERE v.status = 'CONCLUIDA' AND " . self::noPeriodo('v.criada_em') . '
              GROUP BY dia, v.canal
             UNION ALL
             SELECT ' . self::diaLocal('dv.criada_em') . " AS dia, v.canal AS canal, 0 AS quantidade, -SUM(dv.valor_centavos) AS total
               FROM devolucao_venda dv JOIN venda v ON v.id = dv.venda_id
              WHERE v.status = 'CONCLUIDA' AND " . self::noPeriodo('dv.criada_em') . '
              GROUP BY dia, v.canal
             UNION ALL
             SELECT ' . self::diaLocal('d.ocorrido_em') . " AS dia, 'ATACADO' AS canal, COUNT(*) AS quantidade, SUM(d.liquido) AS total
               FROM (" . self::sqlEntregasAtacado() . ') d
              WHERE d.liquido > 0
              GROUP BY dia
             UNION ALL
             SELECT ' . self::diaLocal('o.pago_em') . " AS dia, 'ONLINE' AS canal, COUNT(*) AS quantidade, SUM(o.total_centavos) AS total
               FROM pedido_online o
              WHERE o.status IN {$sp} AND o.pago_em IS NOT NULL AND " . self::noPeriodo('o.pago_em') . '
              GROUP BY dia',
            self::params($p),
        );
        return array_map(static fn ($l) => [
            'data' => (string) $l['dia'],
            'canal' => self::canal($l['canal']),
            'quantidade' => self::i($l['quantidade']),
            'totalCentavos' => self::i($l['total']),
        ], $linhas);
    }

    private static function produtosVendidos(Banco $db, array $p): array
    {
        $sp = self::STATUS_SITE_PAGO;
        $linhas = $db->query(
            "SELECT x.produto_id, pr.codigo_curto AS codigo, pr.nome, x.unidade, x.canal,
                    SUM(x.quantidade) AS quantidade, SUM(x.valor) AS valor
               FROM (
                 SELECT i.produto_id, i.unidade_snapshot AS unidade, v.canal AS canal, i.quantidade_milesimos AS quantidade, i.subtotal_centavos AS valor
                   FROM item_venda i JOIN venda v ON v.id = i.venda_id
                  WHERE v.status = 'CONCLUIDA' AND " . self::noPeriodo('v.criada_em') . "
                 UNION ALL
                 SELECT xd.produto_id, i.unidade_snapshot, v.canal, -xd.quantidade_milesimos, -xd.valor_bruto_centavos
                   FROM item_devolucao xd
                   JOIN item_venda i ON i.id = xd.item_venda_id
                   JOIN devolucao_venda dv ON dv.id = xd.devolucao_id
                   JOIN venda v ON v.id = dv.venda_id
                  WHERE v.status = 'CONCLUIDA' AND " . self::noPeriodo('dv.criada_em') . "
                 UNION ALL
                 SELECT i.produto_id, i.unidade_snapshot, 'ONLINE', i.quantidade_milesimos, i.subtotal_centavos
                   FROM item_pedido_online i JOIN pedido_online o ON o.id = i.pedido_id
                  WHERE o.status IN {$sp} AND o.pago_em IS NOT NULL AND " . self::noPeriodo('o.pago_em') . '
               ) x
               JOIN produto pr ON pr.id = x.produto_id
              GROUP BY x.produto_id, pr.codigo_curto, pr.nome, x.unidade, x.canal',
            self::params($p),
        );
        return array_map(static fn ($l) => [
            'produtoId' => $l['produto_id'],
            'codigo' => $l['codigo'] === null ? null : self::i($l['codigo']),
            'nome' => $l['nome'],
            'unidade' => $l['unidade'],
            'canal' => self::canal($l['canal']),
            'quantidadeMilesimos' => self::i($l['quantidade']),
            'valorCentavos' => self::i($l['valor']),
        ], $linhas);
    }

    private static function relatorioProdutos(Banco $db, array $query): array
    {
        $periodo = self::lerPeriodo($query);
        $q = V::validar(V::object([
            'de' => self::data()->optional(),
            'ate' => self::data()->optional(),
            'canal' => V::enum(D::CANAIS)->optional(),
            'ordem' => V::enum(D::ORDENS_PRODUTOS)->optional(),
            'limite' => V::number()->int()->min(1)->max(50)->optional(),
        ]), self::coagir($query, 'limite'));
        $canal = $q['canal'] ?? null;
        $ordem = $q['ordem'] ?? 'valor';
        $lista = D::agregarProdutos(self::produtosVendidos($db, $periodo), $canal);
        return [
            'periodo' => $periodo,
            'canal' => $canal,
            'ordem' => $ordem,
            'produtos' => D::ordenarProdutos($lista, $ordem),
            'maisVendidos' => D::maisVendidos($lista, $q['limite'] ?? 5),
        ];
    }

    /** @return array<string, array{totalCentavos:int,quantidade:int}> */
    private static function totaisPorCanal(array $linhas): array
    {
        $t = [];
        foreach ($linhas as $l) {
            $t[$l['canal']] ??= ['totalCentavos' => 0, 'quantidade' => 0];
            $t[$l['canal']]['totalCentavos'] = D::somar($t[$l['canal']]['totalCentavos'], $l['totalCentavos']);
            $t[$l['canal']]['quantidade'] = D::somar($t[$l['canal']]['quantidade'], $l['quantidade']);
        }
        return $t;
    }

    /** Vendas do balcão (concluídas) por forma de pagamento; devoluções parciais descontam da forma original. */
    private static function formasDoBalcao(Banco $db, array $p): array
    {
        $linhas = $db->query(
            "SELECT f.forma, SUM(f.valor) AS valor
               FROM (SELECT pg.forma AS forma, pg.valor_centavos AS valor
                       FROM pagamento_venda pg JOIN venda v ON v.id = pg.venda_id
                      WHERE v.status = 'CONCLUIDA' AND v.canal = 'BALCAO' AND " . self::noPeriodo('v.criada_em') . "
                     UNION ALL
                     SELECT pd.forma, -pd.valor_centavos
                       FROM pagamento_devolucao pd
                       JOIN devolucao_venda dv ON dv.id = pd.devolucao_id
                       JOIN venda v ON v.id = dv.venda_id
                      WHERE v.status = 'CONCLUIDA' AND v.canal = 'BALCAO' AND " . self::noPeriodo('dv.criada_em') . ') f
              GROUP BY f.forma',
            self::params($p),
        );
        $balcao = array_fill_keys(D::FORMAS_PAGAMENTO, 0);
        foreach ($linhas as $f) {
            $balcao[$f['forma']] = self::i($f['valor']);
        }
        return $balcao;
    }

    private static function aVistaFiadoDe(array $totais, array $balcao): array
    {
        return D::separarAVistaFiado($balcao, $totais['SITE']['totalCentavos'] ?? 0, $totais['ATACADO']['totalCentavos'] ?? 0);
    }

    /**
     * Custo médio ponderado por produto: entradas com custo até o fim do período (PROVISÓRIO, Q-032).
     * custo × quantidade em DECIMAL (BIGINT × BIGINT estourava no MySQL: "BIGINT value is out of range" → 500 para
     * sempre) e as somas voltam como TEXTO exato; D::custoMedioDeSomas aguenta somas maiores que o int (injecao-02-bypass).
     */
    private static function custosMedios(Banco $db, array $p): array
    {
        $linhas = $db->query(
            "SELECT m.produto_id, CAST(SUM(m.delta_milesimos) AS CHAR) AS q,
                    CAST(SUM(CAST(m.custo_unitario_centavos AS DECIMAL(40,0)) * m.delta_milesimos) AS CHAR) AS v
               FROM movimentacao_estoque m
              WHERE m.tipo = 'ENTRADA' AND m.custo_unitario_centavos IS NOT NULL AND m.delta_milesimos > 0
                AND m.ocorrido_em < ?
              GROUP BY m.produto_id",
            [Util::inicioDoDiaUtc(Util::somarDias($p['ate'], 1))],
        );
        $mapa = [];
        foreach ($linhas as $l) {
            $custo = D::custoMedioDeSomas(D::numeroDoBanco($l['v']), D::numeroDoBanco($l['q']));
            if ($custo !== null) {
                $mapa[$l['produto_id']] = $custo;
            }
        }
        return $mapa;
    }

    private static function margemDoPeriodo(Banco $db, array $periodo): array
    {
        return D::montarMargem(D::agregarProdutos(self::produtosVendidos($db, $periodo)), self::custosMedios($db, $periodo));
    }

    private static function relatorioMargem(Banco $db, array $query): array
    {
        $periodo = self::lerPeriodo($query);
        return ['periodo' => $periodo] + self::margemDoPeriodo($db, $periodo);
    }

    /** Resultado do período: vendas − devoluções/cancelamentos − custo das mercadorias − despesas. */
    private static function relatorioResultado(Banco $db, array $query): array
    {
        $periodo = self::lerPeriodo($query);
        $p = self::params($periodo);
        $sp = self::STATUS_SITE_PAGO;
        $balcao = $db->uma(
            "SELECT COALESCE(SUM(CASE WHEN status IN ('CONCLUIDA','CANCELADA') THEN total_centavos ELSE 0 END), 0) AS bruto,
                    COALESCE(SUM(CASE WHEN status = 'CANCELADA' THEN total_centavos ELSE 0 END), 0) AS cancelado
               FROM venda v WHERE " . self::noPeriodo('v.criada_em'),
            $p,
        );
        $atacado = $db->uma(
            "SELECT COALESCE(SUM(x.valor), 0) AS bruto, COALESCE(SUM(x.estornado), 0) AS estornos
               FROM (SELECT l.valor_centavos AS valor,
                            COALESCE((SELECT SUM(e.valor_centavos) FROM lancamento_fiado e
                                       WHERE e.estorna_id = l.id AND e.tipo = 'ESTORNO_DEBITO'), 0) AS estornado
                       FROM lancamento_fiado l
                      WHERE l.tipo = 'DEBITO' AND l.venda_id IS NULL AND " . self::noPeriodo('l.ocorrido_em') . ') x',
            $p,
        );
        $site = $db->uma(
            "SELECT COALESCE(SUM(total_centavos), 0) AS bruto,
                    COALESCE(SUM(CASE WHEN status = 'CANCELADO' THEN total_centavos ELSE 0 END), 0) AS cancelado
               FROM pedido_online o
              WHERE (o.status IN {$sp} OR o.status = 'CANCELADO') AND o.pago_em IS NOT NULL AND " . self::noPeriodo('o.pago_em'),
            $p,
        );
        $devParcial = $db->uma(
            "SELECT COALESCE(SUM(dv.valor_centavos), 0) AS total
               FROM devolucao_venda dv JOIN venda v ON v.id = dv.venda_id
              WHERE v.status = 'CONCLUIDA' AND " . self::noPeriodo('dv.criada_em'),
            $p,
        );
        $compras = $db->uma(
            'SELECT COALESCE(SUM(c.total_centavos), 0) AS total FROM compra c WHERE ' . self::noPeriodo('c.ocorrido_em'),
            $p,
        );
        $margem = self::margemDoPeriodo($db, $periodo);
        $porCategoria = Despesas::despesasPorCategoria($db, $periodo);

        $vendasPorCanal = ['BALCAO' => self::i($balcao['bruto'] ?? 0), 'ATACADO' => self::i($atacado['bruto'] ?? 0), 'SITE' => self::i($site['bruto'] ?? 0)];
        $devolucoes = [
            'balcaoCanceladas' => self::i($balcao['cancelado'] ?? 0),
            'balcaoDevolucoes' => self::i($devParcial['total'] ?? 0),
            'atacadoEstornos' => self::i($atacado['estornos'] ?? 0),
            'siteCancelados' => self::i($site['cancelado'] ?? 0),
        ];
        $resultado = DespesasDominio::montarResultado(
            D::somar($vendasPorCanal['BALCAO'], $vendasPorCanal['ATACADO'], $vendasPorCanal['SITE']),
            D::somar($devolucoes['balcaoCanceladas'], $devolucoes['balcaoDevolucoes'], $devolucoes['atacadoEstornos'], $devolucoes['siteCancelados']),
            $margem['totais']['custoEstimadoCentavos'],
            D::somar(...array_column($porCategoria, 'valorCentavos')),
        );
        return [
            'periodo' => $periodo,
            'resultado' => $resultado,
            'detalhes' => [
                'vendasPorCanal' => $vendasPorCanal,
                'devolucoes' => $devolucoes,
                'produtosSemCusto' => $margem['totais']['produtosSemCusto'],
                'receitaSemCustoCentavos' => $margem['totais']['receitaSemCustoCentavos'],
                'atacadoSemCustoCentavos' => D::limitar($vendasPorCanal['ATACADO'] - $devolucoes['atacadoEstornos']),
                'comprasNoPeriodoCentavos' => self::i($compras['total'] ?? 0),
                'despesasPorCategoria' => $porCategoria,
            ],
        ];
    }

    private static function csv(string $nome, string $conteudo): Resposta
    {
        return Resposta::bruta($conteudo, 'text/csv; charset=utf-8', 200, [
            'content-disposition' => "attachment; filename=\"{$nome}\"",
            'cache-control' => 'no-store',
        ]);
    }

    public static function registrar(App $app): void
    {
        /** Resumo por canal, série por dia, formas de pagamento, recebimentos do fiado e cancelados do período. */
        $app->get('/api/relatorios/vendas', static function (Req $req) {
            $req->exigir('consulta.relatorios');
            $db = $req->banco;
            $periodo = self::lerPeriodo($req->query);
            $p = self::params($periodo);
            $sp = self::STATUS_SITE_PAGO;

            $porDia = self::vendasPorDia($db, $periodo);
            $totais = self::totaisPorCanal($porDia);
            $balcao = self::formasDoBalcao($db, $periodo);

            $pAnterior = D::periodoAnterior($periodo);
            $totaisAnterior = self::totaisPorCanal(self::vendasPorDia($db, $pAnterior));
            $balcaoAnterior = self::formasDoBalcao($db, $pAnterior);
            $devBalcao = $db->uma(
                "SELECT COUNT(*) AS quantidade, COALESCE(SUM(dv.valor_centavos), 0) AS total
                   FROM devolucao_venda dv JOIN venda v ON v.id = dv.venda_id
                  WHERE v.status = 'CONCLUIDA' AND v.canal = 'BALCAO' AND " . self::noPeriodo('dv.criada_em'),
                $p,
            );

            $site = $db->query(
                "SELECT o.pagamento, SUM(o.total_centavos) AS valor, SUM(o.taxa_entrega_centavos) AS taxa
                   FROM pedido_online o
                  WHERE o.status IN {$sp} AND o.pago_em IS NOT NULL AND " . self::noPeriodo('o.pago_em') . '
                  GROUP BY o.pagamento',
                $p,
            );
            $formasSite = ['PIX' => 0, 'CARTAO' => 0];
            $taxaEntregaSite = 0;
            foreach ($site as $s) {
                $formasSite[$s['pagamento']] = self::i($s['valor']);
                $taxaEntregaSite = D::somar($taxaEntregaSite, $s['taxa']);
            }

            $recebidos = $db->query(
                "SELECT r.forma, COUNT(*) AS quantidade, SUM(r.liquido) AS valor
                   FROM (SELECT l.forma_pagamento AS forma,
                                l.valor_centavos - COALESCE((SELECT SUM(e.valor_centavos) FROM lancamento_fiado e
                                                              WHERE e.estorna_id = l.id AND e.tipo = 'ESTORNO_PAGAMENTO'), 0) AS liquido
                           FROM lancamento_fiado l
                          WHERE l.tipo = 'PAGAMENTO' AND " . self::noPeriodo('l.ocorrido_em') . ') r
                  WHERE r.liquido > 0
                  GROUP BY r.forma
                  ORDER BY SUM(r.liquido) DESC',
                $p,
            );

            $cancBalcao = $db->uma(
                "SELECT SUM(CASE WHEN status = 'CANCELADA' THEN 1 ELSE 0 END) AS quantidade,
                        COALESCE(SUM(CASE WHEN status = 'CANCELADA' THEN total_centavos ELSE 0 END), 0) AS total,
                        COALESCE(SUM(CASE WHEN status = 'CONCLUIDA' THEN desconto_centavos ELSE 0 END), 0) AS desconto
                   FROM venda v WHERE " . self::noPeriodo('v.criada_em'),
                $p,
            );
            $cancSite = $db->uma(
                "SELECT COUNT(*) AS quantidade, COALESCE(SUM(total_centavos), 0) AS total
                   FROM pedido_online o WHERE o.status = 'CANCELADO' AND o.pago_em IS NOT NULL AND " . self::noPeriodo('o.pago_em'),
                $p,
            );

            $recTotal = 0;
            $recQtd = 0;
            $porForma = [];
            foreach ($recebidos as $r) {
                $recTotal = D::somar($recTotal, $r['valor']);
                $recQtd = D::somar($recQtd, $r['quantidade']);
                $porForma[] = ['forma' => $r['forma'], 'valorCentavos' => self::i($r['valor'])];
            }

            return [
                'periodo' => $periodo,
                'resumo' => D::montarResumo($totais),
                'porDia' => D::serieDiaria($periodo, $porDia),
                'formasPagamento' => ['balcao' => $balcao, 'site' => $formasSite],
                'recebimentosFiado' => ['totalCentavos' => $recTotal, 'quantidade' => $recQtd, 'porForma' => $porForma],
                'cancelados' => [
                    'balcao' => ['quantidade' => self::i($cancBalcao['quantidade'] ?? 0), 'totalCentavos' => self::i($cancBalcao['total'] ?? 0)],
                    'site' => ['quantidade' => self::i($cancSite['quantidade'] ?? 0), 'totalCentavos' => self::i($cancSite['total'] ?? 0)],
                ],
                'descontoBalcaoCentavos' => self::i($cancBalcao['desconto'] ?? 0),
                'taxaEntregaSiteCentavos' => $taxaEntregaSite,
                'aVistaFiado' => self::aVistaFiadoDe($totais, $balcao),
                'anterior' => [
                    'periodo' => $pAnterior,
                    'resumo' => D::montarResumo($totaisAnterior),
                    'aVistaFiado' => self::aVistaFiadoDe($totaisAnterior, $balcaoAnterior),
                ],
                'devolucoes' => ['balcao' => ['quantidade' => self::i($devBalcao['quantidade'] ?? 0), 'totalCentavos' => self::i($devBalcao['total'] ?? 0)]],
            ];
        });

        /** Quantidade e valor por produto (balcão e site; o atacado é lançado só pelo valor). */
        $app->get('/api/relatorios/produtos', static function (Req $req) {
            $req->exigir('consulta.relatorios');
            return self::relatorioProdutos($req->banco, $req->query);
        });

        $app->get('/api/relatorios/produtos.csv', static function (Req $req) {
            $req->exigir('consulta.relatorios');
            $r = self::relatorioProdutos($req->banco, $req->query);
            $sufixo = $r['canal'] !== null ? '-' . strtolower($r['canal']) : '';
            return self::csv("vendas-por-produto{$sufixo}-{$r['periodo']['de']}-a-{$r['periodo']['ate']}.csv", D::csvProdutos($r['produtos']));
        });

        $app->get('/api/relatorios/dias.csv', static function (Req $req) {
            $req->exigir('consulta.relatorios');
            $periodo = self::lerPeriodo($req->query);
            $serie = D::serieDiaria($periodo, self::vendasPorDia($req->banco, $periodo));
            return self::csv("vendas-por-dia-{$periodo['de']}-a-{$periodo['ate']}.csv", D::csvDias($serie));
        });

        /** Margem por produto: vendido, receita, custo estimado (custo médio), lucro bruto e margem (IF-24). */
        $app->get('/api/relatorios/margem', static function (Req $req) {
            $req->exigir('consulta.relatorios');
            return self::relatorioMargem($req->banco, $req->query);
        });

        $app->get('/api/relatorios/margem.csv', static function (Req $req) {
            $req->exigir('consulta.relatorios');
            $r = self::relatorioMargem($req->banco, $req->query);
            return self::csv("margem-por-produto-{$r['periodo']['de']}-a-{$r['periodo']['ate']}.csv", D::csvMargem($r));
        });

        /** Resultado do período (padrão: mês atual): vendas − devoluções − custo − despesas (IF-25). */
        $app->get('/api/relatorios/resultado', static function (Req $req) {
            $req->exigir('consulta.relatorios');
            return self::relatorioResultado($req->banco, $req->query);
        });

        $app->get('/api/relatorios/resultado.csv', static function (Req $req) {
            $req->exigir('consulta.relatorios');
            $r = self::relatorioResultado($req->banco, $req->query);
            $csv = DespesasDominio::csvResultado($r['resultado'], $r['periodo'], $r['detalhes']['despesasPorCategoria']);
            return self::csv("resultado-{$r['periodo']['de']}-a-{$r['periodo']['ate']}.csv", $csv);
        });

        /** Fiado hoje: total a receber e quem deve mais (mesma conta de /api/fiado/saldos). */
        $app->get('/api/relatorios/fiado', static function (Req $req) {
            $req->exigir('consulta.relatorios');
            $q = V::validar(V::object(['limite' => V::number()->int()->min(1)->max(50)->optional()]), self::coagir($req->query, 'limite'));
            $saldo = self::SQL_SALDO;
            $linhas = $req->banco->query(
                "SELECT c.id, c.nome, c.tipo, {$saldo} AS saldo, MAX(l.ocorrido_em) AS ultimo
                   FROM cliente c JOIN lancamento_fiado l ON l.cliente_id = c.id
                  GROUP BY c.id, c.nome, c.tipo
                 HAVING {$saldo} > 0
                  ORDER BY saldo DESC, c.nome",
            );
            $devedores = array_map(static fn ($l) => [
                'clienteId' => $l['id'],
                'nome' => $l['nome'],
                'tipo' => $l['tipo'],
                'saldoCentavos' => self::i($l['saldo']),
                'ultimoLancamentoEm' => $l['ultimo'],
            ], $linhas);
            return [
                'totalAReceberCentavos' => D::somar(...array_column($devedores, 'saldoCentavos')),
                'clientesDevendo' => count($devedores),
                'maiores' => array_slice($devedores, 0, $q['limite'] ?? 10),
            ];
        });
    }
}
