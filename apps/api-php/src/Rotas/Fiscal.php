<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Dominio\Fiscal as F;
use Frutas\Fiscal\EmissorFiscal;
use Frutas\Fiscal\Emissores;
use Frutas\Fiscal\Zip;
use Frutas\Nucleo\App;
use Frutas\Nucleo\Banco;
use Frutas\Nucleo\ErroHttp;
use Frutas\Nucleo\ErroValorInvalido;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\Resposta;
use Frutas\Nucleo\Util;
use Frutas\Nucleo\V;

/**
 * NFC-e (apps/api/src/rotas/fiscal.ts; Fase 3 item H; doc 31). Hoje em MODO DE TESTE ('fiscalEmissor' => 'teste'):
 * nota simulada, SEM VALOR FISCAL. Emitir nunca mexe na venda: a nota é um registro à parte (nota_fiscal). Se o
 * emissor falhar ou não responder, a nota fica PENDENTE (ou REJEITADA) e pode ser emitida de novo, com o mesmo número.
 * Permissões (PROVISÓRIAS): fiscal.configurar (ADMIN), fiscal.emitir (ADMIN, OPERADOR), fiscal.consultar (ADMIN,
 * CONSULTA), fiscal.cancelar (ADMIN).
 */
final class Fiscal
{
    // ---------------------------------------------------------------- configuração

    private static function emissor(Req $req): EmissorFiscal
    {
        return Emissores::porNome($req->config['fiscalEmissor'] ?? null);
    }

    /** @return array{config:array,proximoNumeroTeste:int,atualizadaEm:string,atualizadaPorNome:?string} */
    private static function lerConfig(Banco $db, bool $travar = false): array
    {
        // A linha única nasce na primeira leitura (fora da migração: ver 011_fiscal_nfce.sql).
        $db->executar('INSERT INTO fiscal_configuracao (id) VALUES (1) ON DUPLICATE KEY UPDATE id = id');
        $l = $db->uma('SELECT * FROM fiscal_configuracao WHERE id = 1' . ($travar ? ' FOR UPDATE' : ''));
        $nome = null;
        if ($l['atualizada_por'] !== null) {
            $u = $db->uma('SELECT nome FROM usuario WHERE id = ?', [$l['atualizada_por']]);
            $nome = $u['nome'] ?? null;
        }
        $crt = $l['crt'] === null ? null : (int) $l['crt'];
        return [
            'config' => [
                'ambiente' => $l['ambiente'],
                'cnpj' => $l['cnpj'],
                'inscricaoEstadual' => $l['inscricao_estadual'],
                'razaoSocial' => $l['razao_social'],
                'crt' => F::ehCrt($crt) ? $crt : null,
                'serie' => (int) $l['serie'],
                'proximoNumero' => (int) $l['proximo_numero'],
                'cscId' => $l['csc_id'],
            ],
            'proximoNumeroTeste' => (int) $l['proximo_numero_teste'],
            'atualizadaEm' => $l['atualizada_em'],
            'atualizadaPorNome' => $nome,
        ];
    }

    /** Ambiente em que a próxima nota sai de fato: com o emissor simulado é sempre TESTE. */
    private static function ambienteEfetivo(EmissorFiscal $emissor, array $config): string
    {
        return $emissor->simulado() ? 'TESTE' : $config['ambiente'];
    }

    // ---------------------------------------------------------------- dados fiscais

    private static function colunasFiscais(string $a, string $p): string
    {
        return "{$a}.ncm AS {$p}ncm, {$a}.cfop AS {$p}cfop, {$a}.situacao_tributaria AS {$p}st, {$a}.origem AS {$p}origem";
    }

    private static function fiscalDaLinha(array $l, string $p): array
    {
        return [
            'ncm' => $l["{$p}ncm"] ?? null,
            'cfop' => $l["{$p}cfop"] ?? null,
            'situacaoTributaria' => $l["{$p}st"] ?? null,
            'origem' => isset($l["{$p}origem"]) ? (int) $l["{$p}origem"] : null,
        ];
    }

    private static function esquemaDadosFiscais(): V
    {
        return V::object([
            'ncm' => V::string()->limpo()->max(20)->nullable()->optional(),
            'cfop' => V::string()->limpo()->max(10)->nullable()->optional(),
            'situacaoTributaria' => V::string()->limpo()->max(10)->nullable()->optional(),
            'origem' => V::number()->int()->nullable()->optional(),
        ]);
    }

    private static function produtosIncompletos(Banco $db, ?int $crt): array
    {
        $linhas = $db->query(
            'SELECT p.id, p.nome, p.codigo_curto, ' . self::colunasFiscais('fp', 'p_') . ', ' . self::colunasFiscais('fc', 'c_') . '
               FROM produto p
               LEFT JOIN fiscal_produto fp ON fp.produto_id = p.id
               LEFT JOIN fiscal_categoria fc ON fc.categoria_id = p.categoria_id
              WHERE p.ativo = 1
              ORDER BY p.codigo_curto IS NULL, p.codigo_curto',
        );
        return F::produtosSemDadosFiscais(array_map(static fn ($l) => [
            'id' => $l['id'],
            'nome' => $l['nome'],
            'codigoCurto' => $l['codigo_curto'] === null ? null : (int) $l['codigo_curto'],
            'fiscal' => F::dadosFiscaisEfetivos(self::fiscalDaLinha($l, 'p_'), self::fiscalDaLinha($l, 'c_')),
        ], $linhas), $crt);
    }

    // ---------------------------------------------------------------- notas

    private const SELECT_NOTA = '
      SELECT n.*, v.sequencia AS venda_sequencia, v.status AS venda_status, v.criada_em AS venda_criada_em,
             uc.nome AS criada_por_nome, ux.nome AS cancelada_por_nome
        FROM nota_fiscal n
        JOIN venda v ON v.id = n.venda_id
        LEFT JOIN usuario uc ON uc.id = n.criada_por
        LEFT JOIN usuario ux ON ux.id = n.cancelada_por';

    private static function documentoDaLinha(?string $t): ?array
    {
        if ($t === null || $t === '') {
            return null;
        }
        return ['tipo' => strlen($t) === 11 ? 'CPF' : 'CNPJ', 'numero' => $t];
    }

    private static function resumoNota(array $l): array
    {
        $doc = self::documentoDaLinha($l['documento_consumidor']);
        return [
            'id' => $l['id'],
            'vendaId' => $l['venda_id'],
            'vendaNumero' => (int) $l['venda_sequencia'],
            'vendaCancelada' => $l['venda_status'] === 'CANCELADA',
            'vendaEm' => $l['venda_criada_em'],
            'ambiente' => $l['ambiente'],
            'semValorFiscal' => $l['ambiente'] !== 'PRODUCAO',
            'emissor' => $l['emissor'],
            'serie' => (int) $l['serie'],
            'numero' => (int) $l['numero'],
            'status' => $l['status'],
            'statusRotulo' => F::ROTULO_STATUS_NOTA[$l['status']],
            'consumidor' => $doc ? F::formatarDocumento($doc) : null,
            'totalCentavos' => (int) $l['total_centavos'],
            'chave' => $l['chave'],
            'protocolo' => $l['protocolo'],
            'codigoRetorno' => $l['codigo_retorno'],
            'mensagem' => $l['mensagem'],
            'tentativas' => (int) $l['tentativas'],
            'criadaEm' => $l['criada_em'],
            'criadaPorNome' => $l['criada_por_nome'],
            'autorizadaEm' => $l['autorizada_em'],
            'atualizadaEm' => $l['atualizada_em'],
            'canceladaEm' => $l['cancelada_em'],
            'canceladaPorNome' => $l['cancelada_por_nome'],
            'justificativaCancelamento' => $l['justificativa_cancelamento'],
            // Aviso: passou o prazo de cancelamento da SEFAZ (PROVISÓRIO, Q-FIS-06).
            'cancelamentoForaDoPrazo' => $l['status'] === 'AUTORIZADA' && $l['autorizada_em'] !== null
                ? F::cancelamentoForaDoPrazo($l['autorizada_em']) : false,
        ];
    }

    private static function buscarNota(Banco $db, string $id): array
    {
        $l = $db->uma(self::SELECT_NOTA . ' WHERE n.id = ?', [$id]);
        if ($l === null) {
            throw new ErroHttp(404, 'nota não encontrada');
        }
        $config = self::lerConfig($db)['config'];
        return self::resumoNota($l) + [
            // Conteúdo do QR Code do DANFE (no teste, um texto "SEM VALOR FISCAL").
            'qrCode' => $l['url_qrcode'],
            'urlConsulta' => $l['url_consulta'],
            'pedido' => json_decode((string) $l['pedido'], true),
            'emitente' => ['razaoSocial' => $config['razaoSocial'], 'cnpj' => $config['cnpj'], 'inscricaoEstadual' => $config['inscricaoEstadual']],
            'temXml' => $l['xml'] !== null,
        ];
    }

    // ---------------------------------------------------------------- emissão

    /** Passo 1 (transação): confere a venda, monta o pedido e reserva a nota PENDENTE (com número). */
    private static function prepararEmissao(Banco $tx, Req $req, EmissorFiscal $emissor, string $vendaId, ?array $consumidor, string $usuarioId): array
    {
        $v = $tx->uma('SELECT status, total_centavos, desconto_centavos FROM venda WHERE id = ? FOR UPDATE', [$vendaId]);
        if ($v === null) {
            throw new ErroHttp(404, 'venda não encontrada (se foi feita sem internet, ainda não chegou ao servidor: tente depois)');
        }
        $c = self::lerConfig($tx, true);
        $config = $c['config'];
        $ambiente = self::ambienteEfetivo($emissor, $config);

        if (!$emissor->simulado()) {
            if ($config['ambiente'] === 'TESTE') {
                throw new ErroValorInvalido('emissor de verdade configurado, mas o ambiente está em TESTE: escolha homologação ou produção');
            }
            $pendentes = array_filter(F::checklistFiscal([
                'config' => $config,
                'emissorSimulado' => false,
                'produtosSemDadosFiscais' => 0, // conferido item a item abaixo
            ] + Emissores::segredosConfigurados($req->config)), static fn ($i) => !$i['ok']);
            if ($pendentes) {
                throw new ErroValorInvalido('configuração fiscal incompleta: ' . implode(', ', array_column($pendentes, 'texto')));
            }
        }

        $itens = $tx->query(
            'SELECT i.produto_id, i.codigo_curto_snapshot, i.nome_snapshot, i.unidade_snapshot, i.quantidade_milesimos,
                    i.preco_unitario_centavos, i.subtotal_centavos, ' . self::colunasFiscais('fp', 'p_') . ', ' . self::colunasFiscais('fc', 'c_') . '
               FROM item_venda i
               JOIN produto p ON p.id = i.produto_id
               LEFT JOIN fiscal_produto fp ON fp.produto_id = p.id
               LEFT JOIN fiscal_categoria fc ON fc.categoria_id = p.categoria_id
              WHERE i.venda_id = ? ORDER BY i.ordem',
            [$vendaId],
        );
        $pagamentos = $tx->query('SELECT forma, valor_centavos, recebido_centavos FROM pagamento_venda WHERE venda_id = ? ORDER BY ordem', [$vendaId]);
        $notas = $tx->query('SELECT id, status, ambiente, numero, serie, tentativas FROM nota_fiscal WHERE venda_id = ? ORDER BY criada_em', [$vendaId]);

        $venda = [
            'id' => $vendaId,
            'status' => $v['status'],
            'totalCentavos' => (int) $v['total_centavos'],
            'descontoCentavos' => (int) $v['desconto_centavos'],
            'quantidadeItens' => count($itens),
            'itens' => array_map(static fn ($i) => [
                'produtoId' => $i['produto_id'],
                'codigoCurto' => $i['codigo_curto_snapshot'] === null ? null : (int) $i['codigo_curto_snapshot'],
                'nome' => $i['nome_snapshot'],
                'unidade' => $i['unidade_snapshot'],
                'quantidadeMilesimos' => (int) $i['quantidade_milesimos'],
                'precoUnitarioCentavos' => (int) $i['preco_unitario_centavos'],
                'subtotalCentavos' => (int) $i['subtotal_centavos'],
                'fiscal' => F::dadosFiscaisEfetivos(self::fiscalDaLinha($i, 'p_'), self::fiscalDaLinha($i, 'c_')),
            ], $itens),
            'pagamentos' => array_map(static fn ($p) => [
                'forma' => $p['forma'],
                'valorCentavos' => (int) $p['valor_centavos'],
                'recebidoCentavos' => $p['recebido_centavos'] === null ? null : (int) $p['recebido_centavos'],
            ], $pagamentos),
        ];
        F::exigirPodeEmitir(
            $venda,
            array_map(static fn ($n) => ['status' => $n['status'], 'ambiente' => $n['ambiente'], 'numero' => (int) $n['numero']], $notas),
            $ambiente,
        );
        $pedido = F::montarPedidoNota($venda, $consumidor, $config['crt']);
        if (!$emissor->simulado() && $pedido['pendencias']) {
            $lista = implode('; ', array_map(static fn ($p) => $p['descricao'] . ' (' . implode(', ', $p['faltando']) . ')', $pedido['pendencias']));
            throw new ErroValorInvalido("produtos sem dados fiscais: {$lista}");
        }

        // Tentativa anterior (rejeitada ou sem resposta) neste ambiente: reaproveita a linha e o número.
        foreach ($notas as $n) {
            if ($n['ambiente'] === $ambiente && ($n['status'] === 'PENDENTE' || $n['status'] === 'REJEITADA')) {
                $tx->executar(
                    "UPDATE nota_fiscal SET status = 'PENDENTE', pedido = ?, documento_consumidor = ?, total_centavos = ?, atualizada_em = NOW(3)
                      WHERE id = ?",
                    [$pedido, $consumidor['numero'] ?? null, $pedido['totalCentavos'], $n['id']],
                );
                return [
                    'notaId' => $n['id'], 'pedido' => $pedido, 'ambiente' => $ambiente, 'serie' => (int) $n['serie'], 'numero' => (int) $n['numero'],
                    'jaTentada' => $n['status'] === 'PENDENTE' && (int) $n['tentativas'] > 0, 'config' => $config,
                ];
            }
        }

        $numero = $ambiente === 'TESTE' ? $c['proximoNumeroTeste'] : $config['proximoNumero'];
        $tx->executar($ambiente === 'TESTE'
            ? 'UPDATE fiscal_configuracao SET proximo_numero_teste = proximo_numero_teste + 1 WHERE id = 1'
            : 'UPDATE fiscal_configuracao SET proximo_numero = proximo_numero + 1 WHERE id = 1');
        $notaId = Util::uuidv7();
        $tx->executar(
            "INSERT INTO nota_fiscal (id, venda_id, ambiente, emissor, serie, numero, status, documento_consumidor, total_centavos, pedido, criada_por)
             VALUES (?, ?, ?, ?, ?, ?, 'PENDENTE', ?, ?, ?, ?)",
            [$notaId, $vendaId, $ambiente, $emissor->nome(), $config['serie'], $numero, $consumidor['numero'] ?? null, $pedido['totalCentavos'], $pedido, $usuarioId],
        );
        return ['notaId' => $notaId, 'pedido' => $pedido, 'ambiente' => $ambiente, 'serie' => $config['serie'], 'numero' => $numero, 'jaTentada' => false, 'config' => $config];
    }

    /** Passo 2 (fora da transação): chama o emissor e grava o resultado. Falha do emissor = nota PENDENTE. */
    private static function emitirNota(App $app, Req $req, string $vendaId, ?array $consumidor, string $usuarioId): array
    {
        $emissor = self::emissor($req);
        $p = $req->banco->transacao(static fn (Banco $tx) => self::prepararEmissao($tx, $req, $emissor, $vendaId, $consumidor, $usuarioId));
        $r = null;
        try {
            if ($p['jaTentada']) {
                $r = $emissor->consultar($p['notaId']);
            }
            if ($r === null || $r['status'] === 'REJEITADA') {
                $cfg = $p['config'];
                $r = $emissor->emitir($p['pedido'], [
                    'referencia' => $p['notaId'],
                    'ambiente' => $p['ambiente'],
                    'serie' => $p['serie'],
                    'numero' => $p['numero'],
                    'emitidaEm' => Util::agora(),
                    'emitente' => ['cnpj' => $cfg['cnpj'], 'inscricaoEstadual' => $cfg['inscricaoEstadual'], 'razaoSocial' => $cfg['razaoSocial'], 'crt' => $cfg['crt']],
                    'cscId' => $cfg['cscId'],
                ]);
            }
        } catch (\Throwable $e) {
            $app->log("emissor fiscal não respondeu; nota {$p['notaId']} (venda {$vendaId}) fica PENDENTE", $e);
            $r = ['status' => 'PENDENTE', 'mensagem' => 'O emissor não respondeu. A venda está garantida; emita a nota de novo mais tarde.'];
        }

        if ($r['status'] === 'AUTORIZADA' || $r['status'] === 'CONTINGENCIA') {
            $req->banco->executar(
                "UPDATE nota_fiscal SET status = ?, chave = ?, protocolo = ?, xml = ?, url_qrcode = ?, url_consulta = ?,
                        autorizada_em = ?, mensagem = ?, codigo_retorno = NULL, tentativas = tentativas + 1, atualizada_em = NOW(3)
                  WHERE id = ? AND status = 'PENDENTE'",
                [$r['status'], $r['chave'], $r['protocolo'], $r['xml'], $r['qrCode'], $r['urlConsulta'], $r['autorizadaEm'] ?? null, $r['mensagem'], $p['notaId']],
            );
        } else {
            $req->banco->executar(
                "UPDATE nota_fiscal SET status = ?, codigo_retorno = ?, mensagem = ?, tentativas = tentativas + 1, atualizada_em = NOW(3)
                  WHERE id = ? AND status = 'PENDENTE'",
                [$r['status'], $r['status'] === 'REJEITADA' ? ($r['codigo'] ?? null) : null, $r['mensagem'], $p['notaId']],
            );
        }
        return self::buscarNota($req->banco, $p['notaId']);
    }

    // ---------------------------------------------------------------- período / exportação

    /** @return array{de:string,ate:string} */
    private static function lerPeriodo(Req $req): array
    {
        $data = V::string()->regex('/^\d{4}-\d{2}-\d{2}$/', 'use AAAA-MM-DD');
        $q = V::validar(V::object(['de' => $data->optional(), 'ate' => $data->optional()])->passthrough(), $req->query);
        $ate = $q['ate'] ?? Util::dataLocal(Util::agora());
        $de = $q['de'] ?? substr($ate, 0, 8) . '01';
        F::validarPeriodo($de, $ate);
        return ['de' => $de, 'ate' => $ate];
    }

    /** Filtro "coluna dentro do período" (datas locais da loja) com os limites já em UTC. */
    private static function noPeriodo(string $coluna, string $de, string $ate): array
    {
        return ["{$coluna} >= ? AND {$coluna} < ?", [Util::inicioDoDiaUtc($de), Util::inicioDoDiaUtc(Util::somarDias($ate, 1))]];
    }

    private static function arquivo(string $nome, string $tipo, string $conteudo): Resposta
    {
        return Resposta::bruta($conteudo, $tipo, 200, ['content-disposition' => "attachment; filename=\"{$nome}\"", 'cache-control' => 'no-store']);
    }

    private static function notasDoMes(Banco $db, string $mes): array
    {
        $p = F::validarMes($mes);
        [$filtro, $params] = self::noPeriodo('n.criada_em', $p['de'], $p['ate']);
        return $db->query(self::SELECT_NOTA . " WHERE {$filtro} ORDER BY n.ambiente, n.serie, n.numero", $params);
    }

    private static function csvNotas(array $linhas): string
    {
        $num = static fn (string $s) => ['numero' => $s];
        $saida = [['Ambiente', 'Série', 'Número', 'Status', 'Chave de acesso', 'Protocolo', 'Emitida em', 'Venda nº', 'Venda em', 'CPF/CNPJ', 'Total (R$)', 'Cancelada em', 'Justificativa do cancelamento', 'Mensagem']];
        foreach ($linhas as $l) {
            $r = self::resumoNota($l);
            $saida[] = [
                F::ROTULO_AMBIENTE[$r['ambiente']],
                $num((string) $r['serie']),
                $num((string) $r['numero']),
                $r['statusRotulo'],
                $r['chave'] ?? '',
                $r['protocolo'] ?? '',
                Util::dataLocal($r['autorizadaEm'] ?? $r['criadaEm']),
                $num((string) $r['vendaNumero']),
                Util::dataLocal($r['vendaEm']),
                $r['consumidor'] ?? '',
                $num(F::centavosParaCsv($r['totalCentavos'])),
                $r['canceladaEm'] ? Util::dataLocal($r['canceladaEm']) : '',
                $r['justificativaCancelamento'] ?? '',
                $r['mensagem'] ?? '',
            ];
        }
        return F::gerarCsv($saida);
    }

    // ---------------------------------------------------------------- rotas

    public static function registrar(App $app): void
    {
        /** Configuração da loja + checklist do que falta para emitir de verdade (doc 31). */
        $app->get('/api/fiscal/configuracao', static function (Req $req) {
            $req->exigir('fiscal.configurar');
            $emissor = self::emissor($req);
            $c = self::lerConfig($req->banco);
            $incompletos = self::produtosIncompletos($req->banco, $c['config']['crt']);
            $segredos = Emissores::segredosConfigurados($req->config);
            return $c['config'] + [
                'ambienteEfetivo' => self::ambienteEfetivo($emissor, $c['config']),
                'emissor' => ['nome' => $emissor->nome(), 'simulado' => $emissor->simulado()],
            ] + $segredos + [
                'checklist' => F::checklistFiscal(['config' => $c['config'], 'emissorSimulado' => $emissor->simulado(), 'produtosSemDadosFiscais' => count($incompletos)] + $segredos),
                'produtosSemDadosFiscais' => $incompletos,
                'atualizadaEm' => $c['atualizadaEm'],
                'atualizadaPorNome' => $c['atualizadaPorNome'],
            ];
        });

        $app->put('/api/fiscal/configuracao', static function (Req $req) {
            $usuario = $req->exigir('fiscal.configurar');
            $corpo = V::validar(V::object([
                'ambiente' => V::enum(F::AMBIENTES),
                // Texto::limpar em tudo que é digitado (achado injecao-06-residual-2): a razão social sai na nota e no DANFE.
                'cnpj' => V::string()->limpo()->max(30)->nullable(),
                'inscricaoEstadual' => V::string()->limpo()->max(30)->nullable(),
                'razaoSocial' => V::string()->limpo()->max(200)->nullable(),
                'crt' => V::number()->int()->nullable(),
                'serie' => V::number()->int(),
                'proximoNumero' => V::number()->int(),
                'cscId' => V::string()->limpo()->max(20)->nullable(),
            ]), $req->corpo);
            $c = F::validarConfiguracaoFiscal($corpo);
            $req->banco->transacao(static function (Banco $tx) use ($c, $usuario) {
                self::lerConfig($tx, true);
                if ($c['ambiente'] !== 'TESTE') {
                    $m = $tx->uma('SELECT MAX(numero) AS maior FROM nota_fiscal WHERE ambiente = ? AND serie = ?', [$c['ambiente'], $c['serie']]);
                    $maior = $m['maior'] ?? null;
                    if ($maior !== null && $c['proximoNumero'] <= (int) $maior) {
                        throw new ErroValorInvalido('o número ' . (int) $maior . ' já foi usado nesta série: o próximo precisa ser maior');
                    }
                }
                $tx->executar(
                    'UPDATE fiscal_configuracao SET ambiente = ?, cnpj = ?, inscricao_estadual = ?, razao_social = ?, crt = ?, serie = ?,
                            proximo_numero = ?, csc_id = ?, atualizada_em = NOW(3), atualizada_por = ?
                      WHERE id = 1',
                    [$c['ambiente'], $c['cnpj'], $c['inscricaoEstadual'], $c['razaoSocial'], $c['crt'], $c['serie'], $c['proximoNumero'], $c['cscId'], $usuario['id']],
                );
            });
            return ['ok' => true];
        });

        /** Categorias com os dados fiscais (base para os produtos). */
        $app->get('/api/fiscal/categorias', static function (Req $req) {
            $req->exigir('consulta.catalogo');
            $linhas = $req->banco->query(
                'SELECT c.id, c.nome, ' . self::colunasFiscais('fc', 'c_') . '
                   FROM categoria c LEFT JOIN fiscal_categoria fc ON fc.categoria_id = c.id
                  ORDER BY c.ordem, c.nome',
            );
            return array_map(static fn ($l) => ['id' => $l['id'], 'nome' => $l['nome'], 'fiscal' => self::fiscalDaLinha($l, 'c_')], $linhas);
        });

        $app->put('/api/fiscal/categorias/:id', static function (Req $req) {
            $usuario = $req->exigir('fiscal.configurar');
            $id = strtolower($req->id());
            $config = self::lerConfig($req->banco)['config'];
            $d = F::normalizarDadosFiscais(V::validar(self::esquemaDadosFiscais(), $req->corpo), $config['crt']);
            if ($req->banco->uma('SELECT id FROM categoria WHERE id = ?', [$id]) === null) {
                throw new ErroHttp(404, 'categoria não encontrada');
            }
            $req->banco->executar(
                'INSERT INTO fiscal_categoria (categoria_id, ncm, cfop, situacao_tributaria, origem, atualizada_por) VALUES (?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE ncm = VALUES(ncm), cfop = VALUES(cfop), situacao_tributaria = VALUES(situacao_tributaria),
                        origem = VALUES(origem), atualizada_em = NOW(3), atualizada_por = VALUES(atualizada_por)',
                [$id, $d['ncm'], $d['cfop'], $d['situacaoTributaria'], $d['origem'], $usuario['id']],
            );
            return ['id' => $id, 'fiscal' => $d];
        });

        /** Dados fiscais do produto: os próprios, os da categoria e o que vale (produto sobrescreve a categoria). */
        $app->get('/api/fiscal/produtos/:id', static function (Req $req) {
            $req->exigir('consulta.catalogo');
            $id = strtolower($req->id());
            $l = $req->banco->uma(
                'SELECT p.id, c.id AS categoria_id, c.nome AS categoria_nome, ' . self::colunasFiscais('fp', 'p_') . ', ' . self::colunasFiscais('fc', 'c_') . '
                   FROM produto p
                   LEFT JOIN categoria c ON c.id = p.categoria_id
                   LEFT JOIN fiscal_produto fp ON fp.produto_id = p.id
                   LEFT JOIN fiscal_categoria fc ON fc.categoria_id = p.categoria_id
                  WHERE p.id = ?',
                [$id],
            );
            if ($l === null) {
                throw new ErroHttp(404, 'produto não encontrado');
            }
            $config = self::lerConfig($req->banco)['config'];
            $produto = self::fiscalDaLinha($l, 'p_');
            $categoria = $l['categoria_id'] ? ['id' => $l['categoria_id'], 'nome' => $l['categoria_nome'], 'fiscal' => self::fiscalDaLinha($l, 'c_')] : null;
            $efetivo = F::dadosFiscaisEfetivos($produto, $categoria['fiscal'] ?? null);
            return ['produto' => $produto, 'categoria' => $categoria, 'efetivo' => $efetivo, 'faltando' => F::faltandoDadosFiscais($efetivo, $config['crt'])];
        });

        $app->put('/api/fiscal/produtos/:id', static function (Req $req) {
            $usuario = $req->exigir('fiscal.configurar');
            $id = strtolower($req->id());
            $config = self::lerConfig($req->banco)['config'];
            $d = F::normalizarDadosFiscais(V::validar(self::esquemaDadosFiscais(), $req->corpo), $config['crt']);
            if ($req->banco->uma('SELECT id FROM produto WHERE id = ?', [$id]) === null) {
                throw new ErroHttp(404, 'produto não encontrado');
            }
            $req->banco->executar(
                'INSERT INTO fiscal_produto (produto_id, ncm, cfop, situacao_tributaria, origem, atualizada_por) VALUES (?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE ncm = VALUES(ncm), cfop = VALUES(cfop), situacao_tributaria = VALUES(situacao_tributaria),
                        origem = VALUES(origem), atualizada_em = NOW(3), atualizada_por = VALUES(atualizada_por)',
                [$id, $d['ncm'], $d['cfop'], $d['situacaoTributaria'], $d['origem'], $usuario['id']],
            );
            return ['id' => $id, 'fiscal' => $d];
        });

        /**
         * Emite a NFC-e de uma venda. Resposta 200 com a nota em qualquer situação (AUTORIZADA, REJEITADA ou PENDENTE).
         */
        $app->post('/api/fiscal/notas', static function (Req $req) use ($app) {
            $usuario = $req->exigir('fiscal.emitir');
            $corpo = V::validar(V::object([
                'vendaId' => V::string()->uuid(),
                'documento' => V::string()->limpo()->max(30)->nullable()->optional(),
            ]), $req->corpo);
            $consumidor = F::normalizarDocumentoConsumidor($corpo['documento'] ?? null);
            return self::emitirNota($app, $req, strtolower($corpo['vendaId']), $consumidor, $usuario['id']);
        });

        /** Tenta de novo uma nota REJEITADA ou PENDENTE (mesmo número). Sem `documento` no corpo, mantém o da tentativa anterior. */
        $app->post('/api/fiscal/notas/:id/reemitir', static function (Req $req) use ($app) {
            $usuario = $req->exigir('fiscal.emitir');
            $id = strtolower($req->id());
            // Corpo opcional (z.object(...).optional()): sem corpo = ausente.
            $corpo = $req->corpo === null ? [] : V::validar(V::object(['documento' => V::string()->limpo()->max(30)->nullable()->optional()]), $req->corpo);
            $n = $req->banco->uma('SELECT venda_id, status, documento_consumidor FROM nota_fiscal WHERE id = ?', [$id]);
            if ($n === null) {
                throw new ErroHttp(404, 'nota não encontrada');
            }
            if ($n['status'] !== 'REJEITADA' && $n['status'] !== 'PENDENTE') {
                throw new ErroHttp(409, 'nota ' . mb_strtolower(F::ROTULO_STATUS_NOTA[$n['status']], 'UTF-8') . ' não é reemitida');
            }
            $consumidor = array_key_exists('documento', $corpo)
                ? F::normalizarDocumentoConsumidor($corpo['documento'])
                : self::documentoDaLinha($n['documento_consumidor']);
            return self::emitirNota($app, $req, $n['venda_id'], $consumidor, $usuario['id']);
        });

        /** Notas do período (pela data de emissão, fuso da loja), com totais por status e alertas. */
        $app->get('/api/fiscal/notas', static function (Req $req) {
            $req->exigir('fiscal.consultar');
            $emissor = self::emissor($req);
            $periodo = self::lerPeriodo($req);
            $q = V::validar(V::object(['status' => V::enum(F::STATUS_NOTA)->optional()])->passthrough(), $req->query);
            $status = $q['status'] ?? null;
            [$filtro, $params] = self::noPeriodo('n.criada_em', $periodo['de'], $periodo['ate']);
            if ($status !== null) {
                $filtro .= ' AND n.status = ?';
                $params[] = $status;
            }
            $linhas = $req->banco->query(self::SELECT_NOTA . " WHERE {$filtro} ORDER BY n.criada_em DESC, n.numero DESC", $params);
            $notas = array_map(static fn (array $l) => self::resumoNota($l), $linhas);
            $porStatus = array_fill_keys(F::STATUS_NOTA, 0);
            $autorizadasDeVendaCancelada = 0;
            foreach ($notas as $n) {
                $porStatus[$n['status']] += 1;
                if ($n['status'] === 'AUTORIZADA' && $n['vendaCancelada']) {
                    $autorizadasDeVendaCancelada++;
                }
            }
            $config = self::lerConfig($req->banco)['config'];
            return [
                'periodo' => $periodo,
                'modoTeste' => $emissor->simulado(),
                'ambienteEfetivo' => self::ambienteEfetivo($emissor, $config),
                'notas' => $notas,
                'porStatus' => $porStatus,
                // Nota autorizada de venda que foi cancelada depois: precisa cancelar a nota também.
                'autorizadasDeVendaCancelada' => $autorizadasDeVendaCancelada,
            ];
        });

        /** Vendas concluídas do período ainda sem nota emitida no ambiente atual (para emitir depois). */
        $app->get('/api/fiscal/vendas-sem-nota', static function (Req $req) {
            $req->exigir('fiscal.consultar');
            $periodo = self::lerPeriodo($req);
            $config = self::lerConfig($req->banco)['config'];
            $ambiente = self::ambienteEfetivo(self::emissor($req), $config);
            [$filtro, $params] = self::noPeriodo('v.criada_em', $periodo['de'], $periodo['ate']);
            $linhas = $req->banco->query(
                "SELECT v.id, v.sequencia, v.criada_em, v.total_centavos, n.id AS nota_id, n.status AS nota_status, n.mensagem AS nota_mensagem
                   FROM venda v
                   LEFT JOIN nota_fiscal n ON n.venda_id = v.id AND n.ambiente = ? AND n.status IN ('PENDENTE','REJEITADA')
                  WHERE v.status = 'CONCLUIDA' AND v.total_centavos > 0 AND {$filtro}
                    AND NOT EXISTS (SELECT 1 FROM nota_fiscal x WHERE x.venda_id = v.id AND x.ambiente = ? AND x.status IN ('AUTORIZADA','CONTINGENCIA'))
                  ORDER BY v.criada_em DESC
                  LIMIT 500",
                [$ambiente, ...$params, $ambiente],
            );
            return [
                'periodo' => $periodo,
                'ambiente' => $ambiente,
                'vendas' => array_map(static fn ($l) => [
                    'vendaId' => $l['id'],
                    'vendaNumero' => (int) $l['sequencia'],
                    'vendaEm' => $l['criada_em'],
                    'totalCentavos' => (int) $l['total_centavos'],
                    'notaId' => $l['nota_id'],
                    'notaStatus' => $l['nota_status'],
                    'notaMensagem' => $l['nota_mensagem'],
                ], $linhas),
            ];
        });

        $app->get('/api/fiscal/notas/:id', static function (Req $req) {
            $req->exigir('fiscal.consultar');
            return self::buscarNota($req->banco, strtolower($req->id()));
        });

        /** Cancela nota AUTORIZADA (justificativa de 15 a 255 caracteres). Não mexe na venda (essa se cancela em Vendas). */
        $app->post('/api/fiscal/notas/:id/cancelar', static function (Req $req) {
            $usuario = $req->exigir('fiscal.cancelar');
            $id = strtolower($req->id());
            $corpo = V::validar(V::object(['justificativa' => V::string()->limpo()->max(400)]), $req->corpo);
            $justificativa = F::validarJustificativaCancelamento($corpo['justificativa']);
            $n = $req->banco->uma('SELECT status, chave, ambiente, emissor FROM nota_fiscal WHERE id = ?', [$id]);
            if ($n === null) {
                throw new ErroHttp(404, 'nota não encontrada');
            }
            if (!F::podeCancelarNota($n['status'])) {
                throw new ErroHttp(409, 'só nota autorizada pode ser cancelada (esta está ' . mb_strtolower(F::ROTULO_STATUS_NOTA[$n['status']], 'UTF-8') . ')');
            }
            $emissor = self::emissor($req);
            $protocolo = null;
            $xml = null;
            if ($n['emissor'] === $emissor->nome()) {
                $r = $emissor->cancelar(['referencia' => $id, 'chave' => (string) $n['chave'], 'justificativa' => $justificativa]);
                if (!$r['ok']) {
                    throw new ErroHttp(422, 'a SEFAZ/emissor recusou o cancelamento: ' . $r['mensagem']);
                }
                $protocolo = $r['protocolo'];
                $xml = $r['xml'];
            } elseif ($n['ambiente'] !== 'TESTE') {
                throw new ErroHttp(409, "nota emitida por outro emissor ({$n['emissor']}): cancele pelo painel do provedor");
            }
            // Nota de teste de um emissor antigo: só marca como cancelada (nunca teve valor fiscal).
            $alteradas = $req->banco->executar(
                "UPDATE nota_fiscal SET status = 'CANCELADA', cancelada_em = NOW(3), cancelada_por = ?, justificativa_cancelamento = ?,
                        protocolo_cancelamento = ?, xml_cancelamento = ?, atualizada_em = NOW(3)
                  WHERE id = ? AND status = 'AUTORIZADA'",
                [$usuario['id'], $justificativa, $protocolo, $xml, $id],
            );
            if ($alteradas === 0) {
                throw new ErroHttp(409, 'a nota mudou enquanto cancelava; confira a lista');
            }
            return self::buscarNota($req->banco, $id);
        });

        $app->get('/api/fiscal/notas/:id/xml', static function (Req $req) {
            $req->exigir('fiscal.consultar');
            $id = strtolower($req->id());
            $n = $req->banco->uma('SELECT xml, chave FROM nota_fiscal WHERE id = ?', [$id]);
            if ($n === null) {
                throw new ErroHttp(404, 'nota não encontrada');
            }
            if ($n['xml'] === null || $n['xml'] === '') {
                throw new ErroHttp(404, 'esta nota não tem XML (não foi autorizada)');
            }
            return self::arquivo("nfce-{$n['chave']}.xml", 'application/xml; charset=utf-8', $n['xml']);
        });

        /** Exportação do mês para o contador: planilha (CSV). */
        $app->get('/api/fiscal/exportacao.csv', static function (Req $req) {
            $req->exigir('fiscal.consultar');
            $mes = V::validar(V::object(['mes' => V::string()]), $req->query)['mes'];
            $linhas = self::notasDoMes($req->banco, $mes);
            return self::arquivo("notas-fiscais-{$mes}.csv", 'text/csv; charset=utf-8', self::csvNotas($linhas));
        });

        /** Exportação do mês para o contador: ZIP com a planilha e os XMLs (autorizadas e cancelamentos). */
        $app->get('/api/fiscal/exportacao.zip', static function (Req $req) {
            $req->exigir('fiscal.consultar');
            $mes = V::validar(V::object(['mes' => V::string()]), $req->query)['mes'];
            $linhas = self::notasDoMes($req->banco, $mes);
            $arquivos = [['nome' => "notas-fiscais-{$mes}.csv", 'conteudo' => self::csvNotas($linhas)]];
            foreach ($linhas as $l) {
                $pasta = $l['ambiente'] === 'PRODUCAO' ? 'xml' : 'xml-' . strtolower($l['ambiente']) . '-sem-valor-fiscal';
                if ($l['xml']) {
                    $arquivos[] = ['nome' => "{$pasta}/{$l['chave']}-nfce.xml", 'conteudo' => $l['xml']];
                }
                if ($l['xml_cancelamento']) {
                    $arquivos[] = ['nome' => "{$pasta}/{$l['chave']}-cancelamento.xml", 'conteudo' => $l['xml_cancelamento']];
                }
            }
            return self::arquivo("notas-fiscais-{$mes}.zip", 'application/zip', Zip::gerar($arquivos));
        });
    }
}
