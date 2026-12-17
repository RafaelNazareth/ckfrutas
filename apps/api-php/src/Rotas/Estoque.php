<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Dominio\EstoqueReposicao;
use Frutas\Dominio\Tetos;
use Frutas\Nucleo\App;
use Frutas\Nucleo\Banco;
use Frutas\Nucleo\ErroHttp;
use Frutas\Nucleo\ErroIntegridade;
use Frutas\Nucleo\ErroValorInvalido;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\Resposta;
use Frutas\Nucleo\Util;
use Frutas\Nucleo\V;
use Frutas\Servicos\Estoque as ServicoEstoque;

/** Estoque e compras (apps/api/src/rotas/estoque.ts). A movimentação em si está em Servicos\Estoque. */
final class Estoque
{
    /** instanteOpcional do http.ts: ISO com fuso, sem futuro (> 5 min) e sem data absurda no passado (Util::instanteLancamento). */
    private static function instanteOpcional(): V
    {
        return Util::instanteLancamento()->optional();
    }

    private static function unidadeDoProduto(Banco $tx, string $produtoId): string
    {
        $p = $tx->uma('SELECT unidade, nome FROM produto WHERE id = ?', [$produtoId]);
        if ($p === null) {
            throw new ErroHttp(400, "produto {$produtoId} não existe");
        }
        // Cadastro corrompido: erro interno (logado), mesma classe usada na sincronização de vendas.
        if (!EstoqueReposicao::ehUnidade($p['unidade'])) {
            throw new ErroIntegridade("unidade desconhecida no produto {$p['nome']} ({$p['unidade']})");
        }
        return $p['unidade'];
    }

    public static function registrar(App $app): void
    {
        $app->get('/api/fornecedores', static function (Req $req) {
            $req->exigir('estoque.compra');
            return $req->banco->query('SELECT id, nome, telefone, ativo FROM fornecedor ORDER BY nome');
        });

        $app->post('/api/fornecedores', static function (Req $req) {
            $req->exigir('estoque.compra');
            $d = V::validar(V::object([
                'nome' => V::string()->limpo()->trim()->min(1)->max(120)->regex('/[\p{L}\p{N}]/u', 'o nome precisa ter letras ou números'),
                'telefone' => V::string()->limpo()->trim()->max(30)->optional(),
            ]), $req->corpo);
            $id = Util::uuidv7();
            $req->banco->executar('INSERT INTO fornecedor (id, nome, telefone) VALUES (?, ?, ?)', [$id, $d['nome'], $d['telefone'] ?? null]);
            return Resposta::json(['id' => $id], 201);
        });

        /** Compra = entrada de mercadoria (RF-067). Custo e fornecedor opcionais até a cliente confirmar (Q-032). */
        $app->post('/api/compras', static function (Req $req) {
            $usuario = $req->exigir('estoque.compra');
            $d = V::validar(V::object([
                'fornecedorId' => V::string()->uuid()->optional(),
                'observacao' => V::string()->limpo(true)->trim()->max(500)->optional(),
                'ocorridoEm' => self::instanteOpcional(),
                'itens' => V::array(V::object([
                    'produtoId' => V::string()->uuid(),
                    'quantidadeMilesimos' => V::number()->int()->positive()->max(Tetos::MAX_MILESIMOS),
                    'custoUnitarioCentavos' => V::number()->int()->min(0)->max(Tetos::MAX_CUSTO_UNITARIO_CENTAVOS)->optional(),
                ]))->min(1)->max(200),
            ]), $req->corpo);
            $compraId = Util::uuidv7();
            $ocorrido = isset($d['ocorridoEm']) ? Util::instante($d['ocorridoEm']) : null;
            $req->banco->transacao(static function (Banco $tx) use ($d, $usuario, $compraId, $ocorrido) {
                $total = 0;
                $somaComCusto = 0;
                $quantidadePorProduto = [];
                foreach ($d['itens'] as $item) {
                    $unidade = self::unidadeDoProduto($tx, strtolower($item['produtoId']));
                    EstoqueReposicao::validarQuantidade($unidade, $item['quantidadeMilesimos']);
                    // Tetos no AGREGADO, não só por linha (achado injecao-02-bypass): 100 linhas no teto somavam
                    // trilhões e deixavam os relatórios de margem/resultado em erro.
                    $k = strtolower($item['produtoId']);
                    $quantidadePorProduto[$k] = ($quantidadePorProduto[$k] ?? 0) + $item['quantidadeMilesimos'];
                    if ($quantidadePorProduto[$k] > Tetos::MAX_MILESIMOS) {
                        throw new ErroValorInvalido('quantidade somada de um mesmo produto acima do limite da compra');
                    }
                    if (array_key_exists('custoUnitarioCentavos', $item)) {
                        // Só inteiros (antes era float: com valores gigantes o total virava 0 em silêncio — injecao-02).
                        // Pelos tetos, custo × quantidade ≤ 1e17 e a soma de 200 linhas ≤ 2e19 é barrada antes de estourar:
                        // cada parcela ≤ 1e14 e o teto do total (1e10) é conferido a cada linha. Arredonda meio centavo para cima.
                        $somaComCusto += intdiv($item['custoUnitarioCentavos'] * $item['quantidadeMilesimos'] + 500, 1000);
                        if ($somaComCusto > Tetos::MAX_CENTAVOS) {
                            throw new ErroValorInvalido('total da compra acima do limite (R$ 100 milhões); confira as quantidades e os custos');
                        }
                    } else {
                        $total = null;
                    }
                }
                if ($total !== null) {
                    $total = $somaComCusto;
                }
                $tx->executar(
                    'INSERT INTO compra (id, fornecedor_id, observacao, total_centavos, usuario_id, ocorrido_em)
                     VALUES (?, ?, ?, ?, ?, COALESCE(?, NOW(3)))',
                    [$compraId, isset($d['fornecedorId']) ? strtolower($d['fornecedorId']) : null, $d['observacao'] ?? null, $total, $usuario['id'], $ocorrido],
                );
                foreach ($d['itens'] as $item) {
                    ServicoEstoque::aplicarMovimentacao($tx, [
                        'produtoId' => strtolower($item['produtoId']),
                        'tipo' => 'ENTRADA',
                        'deltaMilesimos' => $item['quantidadeMilesimos'],
                        'custoUnitarioCentavos' => $item['custoUnitarioCentavos'] ?? null,
                        'origemTipo' => 'COMPRA',
                        'origemId' => $compraId,
                        'usuarioId' => $usuario['id'],
                        'ocorridoEm' => $ocorrido,
                    ]);
                }
            });
            return Resposta::json(['id' => $compraId], 201);
        });

        /** Perda (fruta estragada) ou ajuste por contagem. Motivo obrigatório (RF-012). */
        $app->post('/api/estoque/ajustes', static function (Req $req) {
            $usuario = $req->exigir('estoque.perda_ajuste');
            $d = V::validar(V::object([
                'produtoId' => V::string()->uuid(),
                'tipo' => V::enum(['PERDA', 'AJUSTE']),
                'deltaMilesimos' => V::number()->int()->min(-Tetos::MAX_MILESIMOS)->max(Tetos::MAX_MILESIMOS)
                    ->refine(static fn ($v) => $v !== 0, 'quantidade não pode ser zero'),
                'motivo' => V::string()->limpo()->trim()->min(3)->max(300),
            ]), $req->corpo);
            $produtoId = strtolower($d['produtoId']);
            $saldo = $req->banco->transacao(static function (Banco $tx) use ($d, $usuario, $produtoId) {
                $unidade = self::unidadeDoProduto($tx, $produtoId);
                EstoqueReposicao::validarQuantidade($unidade, abs($d['deltaMilesimos']));
                return ServicoEstoque::aplicarMovimentacao($tx, [
                    'produtoId' => $produtoId,
                    'tipo' => $d['tipo'],
                    'deltaMilesimos' => $d['deltaMilesimos'],
                    'motivo' => $d['motivo'],
                    'usuarioId' => $usuario['id'],
                    'origemTipo' => $d['tipo'],
                ]);
            });
            return Resposta::json(['saldoMilesimos' => $saldo], 201);
        });

        /** Lista de reposição: produtos ativos com saldo <= estoque mínimo. */
        $app->get('/api/estoque/reposicao', static function (Req $req) {
            $req->exigir('consulta.catalogo');
            $linhas = $req->banco->query(
                'SELECT p.id, p.codigo_curto, p.nome, p.unidade, p.ativo, p.esgotado_manual, p.estoque_minimo_milesimos,
                        COALESCE(s.quantidade_milesimos, 0) AS saldo
                   FROM produto p LEFT JOIN saldo_estoque s ON s.produto_id = p.id
                  WHERE p.ativo = 1 AND p.estoque_minimo_milesimos IS NOT NULL',
            );
            $produtos = EstoqueReposicao::listaReposicao(array_map(static fn ($l) => [
                'id' => $l['id'],
                'codigoCurto' => (int) $l['codigo_curto'],
                'nome' => $l['nome'],
                'unidade' => $l['unidade'],
                'ativo' => (bool) $l['ativo'],
                'esgotadoManual' => (bool) $l['esgotado_manual'],
                'saldoMilesimos' => (int) Util::num($l['saldo']),
                'estoqueMinimoMilesimos' => (int) Util::num($l['estoque_minimo_milesimos']),
            ], $linhas));
            $produtos = array_map(static fn ($p) => $p + ['faltaMilesimos' => EstoqueReposicao::faltaParaMinimo($p['saldoMilesimos'], $p['estoqueMinimoMilesimos'])], $produtos);
            return ['quantidade' => count($produtos), 'produtos' => $produtos];
        });

        $app->get('/api/estoque/:produtoId/movimentacoes', static function (Req $req) {
            $req->exigir('consulta.catalogo');
            $produtoId = strtolower($req->id('produtoId'));
            $linhas = $req->banco->query(
                'SELECT m.id, m.tipo, m.delta_milesimos, m.custo_unitario_centavos, m.motivo, m.origem_tipo, m.ocorrido_em,
                        u.nome AS usuario_nome
                   FROM movimentacao_estoque m LEFT JOIN usuario u ON u.id = m.usuario_id
                  WHERE m.produto_id = ? ORDER BY m.ocorrido_em DESC, m.id DESC LIMIT 500',
                [$produtoId],
            );
            return array_map(static fn ($l) => [
                'id' => $l['id'],
                'tipo' => $l['tipo'],
                'deltaMilesimos' => Util::num($l['delta_milesimos']),
                'custoUnitarioCentavos' => $l['custo_unitario_centavos'] === null ? null : Util::num($l['custo_unitario_centavos']),
                'motivo' => $l['motivo'],
                'origemTipo' => $l['origem_tipo'],
                'usuarioNome' => $l['usuario_nome'],
                'ocorridoEm' => $l['ocorrido_em'],
            ], $linhas);
        });
    }
}
