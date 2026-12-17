<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Dominio\CaixaGaveta;
use Frutas\Dominio\RelatoriosDominio as RD;
use Frutas\Nucleo\App;
use Frutas\Nucleo\Banco;
use Frutas\Nucleo\ErroHttp;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\Resposta;
use Frutas\Nucleo\Util;
use Frutas\Nucleo\V;

/**
 * Movimentos de caixa do PDV (apps/api/src/rotas/caixa.ts, doc 24): abertura com fundo de troco, sangria,
 * suprimento e fechamento. PROVISÓRIO (doc 19 item 4): abrir NÃO é exigido para vender; a diferença só fica registrada.
 * Os ids (sessão e movimento) vêm do caixa: reenviar o mesmo pedido devolve o que já foi gravado (200).
 */
final class Caixa
{
    private const SELECT_SESSAO = '
      SELECT s.id, s.dispositivo_id, s.aberta_em, s.aberta_por, s.fundo_centavos, s.fechada_em, s.fechada_por,
             s.contado_centavos, s.esperado_centavos, s.observacao,
             ua.nome AS aberta_por_nome, uf.nome AS fechada_por_nome
        FROM sessao_caixa s
        JOIN usuario ua ON ua.id = s.aberta_por
        LEFT JOIN usuario uf ON uf.id = s.fechada_por';

    /** Monta a sessão com movimentos e o resumo (vendas por forma, gaveta, diferença se fechada). */
    public static function montarSessao(Banco $db, array $s): array
    {
        $movimentos = $db->query(
            'SELECT m.id, m.tipo, m.valor_centavos, m.motivo, u.nome AS usuario_nome, m.criado_em
               FROM movimento_caixa m JOIN usuario u ON u.id = m.usuario_id
              WHERE m.sessao_id = ? ORDER BY m.criado_em, m.id',
            [$s['id']],
        );
        // Vendas deste caixa dentro da sessão (até o fechamento, se fechada).
        $janela = "JOIN sessao_caixa s ON s.id = ?
                   WHERE v.dispositivo_id = s.dispositivo_id AND v.status = 'CONCLUIDA' AND v.criada_em >= s.aberta_em
                     AND (s.fechada_em IS NULL OR v.criada_em <= s.fechada_em)";
        $params = [$s['id']];
        $vendas = $db->uma("SELECT COUNT(*) AS qtd, COALESCE(SUM(v.total_centavos), 0) AS total FROM venda v {$janela}", $params)
            ?? ['qtd' => 0, 'total' => 0];
        $pagamentos = $db->query(
            "SELECT p.forma, p.conta_recebimento AS conta, SUM(p.valor_centavos) AS valor
               FROM pagamento_venda p JOIN venda v ON v.id = p.venda_id {$janela}
              GROUP BY p.forma, p.conta_recebimento
              ORDER BY p.forma, p.conta_recebimento IS NOT NULL, p.conta_recebimento",
            $params,
        );
        // Tudo saturado em ±2^53−1 (RD::somar/limitar): valor gigante já gravado não derruba a sessão (injecao-02-extrato).
        $porForma = array_fill_keys(CaixaGaveta::FORMAS_PAGAMENTO, 0);
        foreach ($pagamentos as $p) {
            $porForma[$p['forma']] = RD::somar($porForma[$p['forma']] ?? 0, $p['valor']);
        }
        $movs = array_map(static fn ($m) => [
            'id' => $m['id'],
            'tipo' => $m['tipo'],
            'valorCentavos' => RD::limitar($m['valor_centavos']),
            'motivo' => $m['motivo'],
            'usuarioNome' => $m['usuario_nome'],
            'criadoEm' => $m['criado_em'],
        ], $movimentos);
        // Devoluções parciais (Q-015) pagas em dinheiro por esta gaveta.
        $devolvido = $db->uma(
            "SELECT COALESCE(SUM(p.valor_centavos), 0) AS total
               FROM pagamento_devolucao p JOIN devolucao_venda d ON d.id = p.devolucao_id
              WHERE d.sessao_caixa_id = ? AND p.forma = 'DINHEIRO'",
            $params,
        ) ?? ['total' => 0];
        // Leitura do que já foi gravado: sem revalidar o fundo (exigirCentavos) e com somas saturadas.
        $gaveta = CaixaGaveta::calcularGavetaGravada($s['fundo_centavos'], $porForma['DINHEIRO'], $devolvido['total'], $movs);
        $fechada = $s['fechada_em'] !== null;
        $contado = $s['contado_centavos'] === null ? null : RD::limitar($s['contado_centavos']);
        $esperado = $s['esperado_centavos'] === null ? null : RD::limitar($s['esperado_centavos']);
        return [
            'id' => $s['id'],
            'dispositivoId' => $s['dispositivo_id'],
            'abertaEm' => $s['aberta_em'],
            'abertaPorNome' => $s['aberta_por_nome'],
            'fundoCentavos' => RD::limitar($s['fundo_centavos']),
            'fechadaEm' => $fechada ? $s['fechada_em'] : null,
            'fechadaPorNome' => $s['fechada_por_nome'],
            'contadoCentavos' => $contado,
            'esperadoCentavos' => $esperado,
            'observacao' => $s['observacao'],
            'movimentos' => $movs,
            'resumo' => [
                'quantidadeVendas' => RD::limitar($vendas['qtd']),
                'totalVendasCentavos' => RD::limitar($vendas['total']),
                'porForma' => $porForma,
                'porConta' => array_map(static fn ($p) => [
                    'forma' => $p['forma'],
                    'contaRecebimento' => $p['conta'],
                    'valorCentavos' => RD::limitar($p['valor']),
                ], $pagamentos),
                'gaveta' => $gaveta,
                'diferenca' => $fechada && $contado !== null && $esperado !== null ? CaixaGaveta::diferencaGravada($contado, $esperado) : null,
            ],
        ];
    }

    private static function buscarSessao(Banco $db, string $id, bool $travar = false): ?array
    {
        if ($travar) {
            $db->query('SELECT id FROM sessao_caixa WHERE id = ? FOR UPDATE', [$id]);
        }
        return $db->uma(self::SELECT_SESSAO . ' WHERE s.id = ?', [$id]);
    }

    private static function exigirSessao(Banco $db, string $id, bool $travar = false): array
    {
        $s = self::buscarSessao($db, $id, $travar);
        if ($s === null) {
            throw new ErroHttp(404, 'sessão de caixa não encontrada');
        }
        return $s;
    }

    public static function registrar(App $app): void
    {
        /** Sessão aberta deste caixa (ou null), com movimentos e resumo até agora. */
        $app->get('/api/caixa/sessao', static function (Req $req) {
            $req->exigir('caixa.movimentar');
            $q = V::validar(V::object(['dispositivoId' => V::string()->uuid()]), $req->query);
            $s = $req->banco->uma(self::SELECT_SESSAO . ' WHERE s.dispositivo_id = ? AND s.fechada_em IS NULL', [strtolower($q['dispositivoId'])]);
            return ['sessao' => $s !== null ? self::montarSessao($req->banco, $s) : null];
        });

        /** Abre o caixa com o fundo de troco (pode ser zero). 400 se este caixa já estiver aberto. */
        $app->post('/api/caixa/abrir', static function (Req $req) {
            $usuario = $req->exigir('caixa.movimentar');
            $d = V::validar(V::object([
                'id' => V::string()->uuid(),
                'dispositivoId' => V::string()->uuid(),
                'dispositivoNome' => V::string()->limpo()->trim()->min(1)->max(60)->optional(),
                'fundoCentavos' => V::number()->int()->max(\Frutas\Dominio\Tetos::MAX_CENTAVOS),
            ]), $req->corpo);
            $fundo = CaixaGaveta::validarFundoTroco($d['fundoCentavos']);
            $id = strtolower($d['id']);
            $dispositivoId = strtolower($d['dispositivoId']);
            [$linha, $nova] = $req->banco->transacao(static function (Banco $tx) use ($d, $id, $dispositivoId, $fundo, $usuario) {
                // Garante o caixa cadastrado e trava a linha: duas aberturas ao mesmo tempo esperam.
                $tx->executar(
                    'INSERT INTO dispositivo (id, nome, ultimo_contato_em) VALUES (?, ?, NOW(3))
                     ON DUPLICATE KEY UPDATE ultimo_contato_em = NOW(3)',
                    [$dispositivoId, $d['dispositivoNome'] ?? 'Caixa'],
                );
                $tx->query('SELECT id FROM dispositivo WHERE id = ? FOR UPDATE', [$dispositivoId]);
                $existente = self::buscarSessao($tx, $id);
                if ($existente !== null) {
                    if ($existente['dispositivo_id'] !== $dispositivoId || (int) Util::num($existente['fundo_centavos']) !== $fundo) {
                        throw new ErroHttp(409, 'já existe outra abertura de caixa com este id');
                    }
                    return [$existente, false];
                }
                $aberta = $tx->uma('SELECT id FROM sessao_caixa WHERE dispositivo_id = ? AND fechada_em IS NULL', [$dispositivoId]);
                if ($aberta !== null) {
                    throw new ErroHttp(400, 'este caixa já está aberto; feche o caixa antes de abrir de novo');
                }
                $tx->executar(
                    'INSERT INTO sessao_caixa (id, dispositivo_id, aberta_por, fundo_centavos) VALUES (?, ?, ?, ?)',
                    [$id, $dispositivoId, $usuario['id'], $fundo],
                );
                return [self::exigirSessao($tx, $id), true];
            });
            return Resposta::json(['sessao' => self::montarSessao($req->banco, $linha)], $nova ? 201 : 200);
        });

        /** Sangria (retirada) ou suprimento (reforço de troco). Sangria acima do esperado em dinheiro: 400. */
        $app->post('/api/caixa/movimentos', static function (Req $req) {
            $usuario = $req->exigir('caixa.movimentar');
            $d = V::validar(V::object([
                'id' => V::string()->uuid(),
                'sessaoId' => V::string()->uuid(),
                'tipo' => V::enum(CaixaGaveta::TIPOS),
                'valorCentavos' => V::number()->int()->max(\Frutas\Dominio\Tetos::MAX_CENTAVOS),
                'motivo' => V::string()->limpo()->max(CaixaGaveta::MAX_MOTIVO * 2)->nullable()->optional(),
            ]), $req->corpo);
            $mov = CaixaGaveta::validarMovimento($d['tipo'], $d['valorCentavos'], $d['motivo'] ?? null);
            $id = strtolower($d['id']);
            $sessaoId = strtolower($d['sessaoId']);
            [$linha, $novo] = $req->banco->transacao(static function (Banco $tx) use ($mov, $id, $sessaoId, $usuario) {
                // Trava a sessão: movimentos e fechamento do mesmo caixa acontecem um de cada vez.
                $s = self::exigirSessao($tx, $sessaoId, true);
                $existente = $tx->uma('SELECT sessao_id, tipo, valor_centavos, motivo FROM movimento_caixa WHERE id = ?', [$id]);
                if ($existente !== null) {
                    $igual = $existente['sessao_id'] === $sessaoId
                        && $existente['tipo'] === $mov['tipo']
                        && (int) Util::num($existente['valor_centavos']) === $mov['valorCentavos']
                        && $existente['motivo'] === $mov['motivo'];
                    if (!$igual) {
                        throw new ErroHttp(409, 'já existe outro movimento de caixa com este id');
                    }
                    return [$s, false];
                }
                if ($s['fechada_em'] !== null) {
                    throw new ErroHttp(400, 'este caixa já foi fechado; abra o caixa de novo para lançar');
                }
                if ($mov['tipo'] === 'SANGRIA') {
                    $atual = self::montarSessao($tx, $s);
                    CaixaGaveta::conferirSangria($mov['valorCentavos'], $atual['resumo']['gaveta']['esperadoCentavos']);
                }
                $tx->executar(
                    'INSERT INTO movimento_caixa (id, sessao_id, tipo, valor_centavos, motivo, usuario_id) VALUES (?, ?, ?, ?, ?, ?)',
                    [$id, $sessaoId, $mov['tipo'], $mov['valorCentavos'], $mov['motivo'], $usuario['id']],
                );
                return [$s, true];
            });
            return Resposta::json(['sessao' => self::montarSessao($req->banco, $linha)], $novo ? 201 : 200);
        });

        /** Fecha o caixa: grava o contado e o esperado (retrato do momento) e devolve o resumo. Não apaga nada. */
        $app->post('/api/caixa/fechar', static function (Req $req) {
            $usuario = $req->exigir('caixa.fechar');
            $d = V::validar(V::object([
                'sessaoId' => V::string()->uuid(),
                'contadoCentavos' => V::number()->int()->max(\Frutas\Dominio\Tetos::MAX_CENTAVOS),
                'observacao' => V::string()->limpo(true)->trim()->max(500)->nullable()->optional(),
            ]), $req->corpo);
            $sessaoId = strtolower($d['sessaoId']);
            $linha = $req->banco->transacao(static function (Banco $tx) use ($d, $sessaoId, $usuario) {
                $s = self::exigirSessao($tx, $sessaoId, true);
                if ($s['fechada_em'] !== null) {
                    // Reenvio do mesmo fechamento (ex.: a resposta se perdeu): devolve o que já foi gravado.
                    if ((int) Util::num($s['contado_centavos']) === $d['contadoCentavos']) {
                        return $s;
                    }
                    throw new ErroHttp(400, 'este caixa já foi fechado com outro valor contado');
                }
                $atual = self::montarSessao($tx, $s);
                $esperado = $atual['resumo']['gaveta']['esperadoCentavos'];
                CaixaGaveta::diferenca($d['contadoCentavos'], $esperado); // valida o contado (ErroValorInvalido → 400)
                $obs = $d['observacao'] ?? null;
                $tx->executar(
                    'UPDATE sessao_caixa
                        SET fechada_em = NOW(3), fechada_por = ?, contado_centavos = ?, esperado_centavos = ?, observacao = ?
                      WHERE id = ?',
                    [$usuario['id'], $d['contadoCentavos'], $esperado, $obs === '' ? null : $obs, $sessaoId],
                );
                return self::exigirSessao($tx, $sessaoId);
            });
            return ['sessao' => self::montarSessao($req->banco, $linha)];
        });
    }
}
