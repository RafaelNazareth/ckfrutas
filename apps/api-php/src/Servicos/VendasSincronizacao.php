<?php
declare(strict_types=1);

namespace Frutas\Servicos;

use Frutas\Dominio\Permissoes;
use Frutas\Dominio\Tetos;
use Frutas\Dominio\VendasDominio as D;
use Frutas\Nucleo\App;
use Frutas\Nucleo\Banco;
use Frutas\Nucleo\ErroHttp;
use Frutas\Nucleo\ErroIntegridade;
use Frutas\Nucleo\ErrosBanco;
use Frutas\Nucleo\ErroValorInvalido;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\Util;
use Frutas\Nucleo\V;

/**
 * Sincronização das vendas do caixa (POST /api/vendas/sincronizar), cópia de apps/api/src/rotas/vendas.ts.
 * Contrato: docs/analise/11_ESPECIFICACAO_SINCRONIZACAO.md.
 * - O id da venda é gerado no caixa e é a chave de idempotência (operacao_recebida.id = venda.id).
 * - Cada venda em transação própria; uma inválida não bloqueia as outras do lote.
 * - A venda offline é um fato: falta de estoque, preço diferente, desconto sem permissão, sequência fora de ordem ou
 *   relógio adiantado NÃO rejeitam; viram conflito.
 * - Nada some sem rastro: toda rejeição fica em operacao_recebida (ou em conflito, sem id válido) com o payload.
 * - Erro transitório do banco é re-tentado (1 vez, espera curta); persistindo, o lote responde 503 e o caixa reenvia.
 *   Erro de dado do banco vira REJEITADA "erro ao gravar".
 * - Qualquer outro erro numa venda é logado e a venda fica FORA da resposta (o caixa trata como PENDENTE e reenvia).
 */
final class VendasSincronizacao
{
    /** PROVISÓRIO: doc 11 §11.4 item 5 ("limite a definir"). */
    private const TOLERANCIA_RELOGIO_MS = 5 * 60_000;
    /**
     * PROVISÓRIO (pergunta pendente à cliente — registrar no doc 16): venda com data mais antiga que isto vira conflito
     * DATA_RETROATIVA para a loja conferir (achado infra-01). A venda continua valendo com a data do caixa (é um fato:
     * um caixa pode ficar dias sem internet); o que muda é que a retroação deixa de passar em silêncio.
     */
    private const MAX_RETROACAO_MS = 7 * 24 * 3600_000;
    /** Perfis que podem sincronizar venda feita por outra pessoa sem conflito de autoria. */
    private const PERFIS_SINCRONIZAM_POR_OUTROS = ['ADMIN'];
    private const MAX_VENDAS_POR_LOTE = 100;
    /** Tentativas por venda diante de erro transitório do banco (1 + 1 nova; o PHP não deve segurar a requisição). */
    private const MAX_TENTATIVAS = 2;
    private const ESPERA_US = 50_000;
    private const MAX_INTEGER = 2_147_483_647;
    private const MOTIVO_DIVERGENTE = 'id repetido com conteúdo diferente';
    private const RE_UUID = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    private static ?V $schemaVenda = null;

    private static function textoSemNul(int $max, bool $multilinha = false): V
    {
        return V::string()
            ->refine(static fn ($s) => !str_contains($s, "\0"), 'caractere NUL (\\u0000) não é permitido')
            ->limpo($multilinha) // controles e marcas de direção (injecao-06-residual)
            ->trim()
            ->max($max);
    }

    private static function inteiro(): V
    {
        return V::number()->int()->max(D::MAX_SEGURO);
    }

    /** Dinheiro com o teto da API (Tetos, achado injecao-02-bypass): antes só MAX_SAFE_INTEGER. */
    private static function centavos(): V
    {
        return V::number()->int()->max(Tetos::MAX_CENTAVOS);
    }

    private static function schemaVenda(): V
    {
        return self::$schemaVenda ??= V::object([
            'id' => V::string()->uuid(),
            'sequencia' => self::inteiro()->positive(),
            'versaoSchema' => V::number()->int()->positive()->max(self::MAX_INTEGER)->optional(),
            // Mesmo piso dos lançamentos (Util::LANCAMENTO_MAIS_ANTIGO): data antes de 2000 é erro ou fraude e não pode
            // virar fiado/estoque em 0001-01-01 (achado injecao-03-bypass-sync). Futuro continua virando conflito
            // RELOGIO_DIVERGENTE (doc 11), com estoque e fiado na hora do servidor.
            'criadaEm' => V::string()->datetime()->refine(
                static fn ($v) => ($d = Util::instante($v)) !== null && $d >= new \DateTimeImmutable(Util::LANCAMENTO_MAIS_ANTIGO),
                'data muito antiga (antes de 2000); confira o relógio do caixa',
            ),
            'usuarioId' => V::string()->uuid()->nullable()->optional(),
            'clienteId' => V::string()->uuid()->nullable()->optional(),
            'descontoCentavos' => self::centavos()->min(0)->optional(),
            'totalCentavos' => self::centavos()->min(0),
            'observacao' => self::textoSemNul(500, true)->nullable()->optional(),
            'itens' => V::array(V::object([
                'produtoId' => V::string()->uuid(),
                'quantidadeMilesimos' => V::number()->int()->positive()->max(Tetos::MAX_MILESIMOS),
                'precoUnitarioCentavos' => self::centavos()->min(0),
                'codigoLido' => self::textoSemNul(60)->nullable()->optional(),
                'origemPeso' => V::enum(['BALANCA', 'DIGITADO'])->nullable()->optional(),
            ]))->min(1)->max(200),
            'pagamentos' => V::array(V::object([
                'forma' => V::enum(D::FORMAS_PAGAMENTO),
                'valorCentavos' => self::centavos()->positive(),
                'recebidoCentavos' => self::centavos()->min(0)->nullable()->optional(),
                'contaRecebimento' => V::enum(array_keys(D::CONTAS_RECEBIMENTO))->nullable()->optional(),
            ]))->max(10),
        ]);
    }

    // ------------------------------------------------------------------ utilidades

    /** JSON com chaves em ordem: o mesmo conteúdo gera o mesmo hash, qualquer que seja a ordem das chaves. */
    private static function jsonCanonico(mixed $v): string
    {
        if (is_array($v)) {
            if (array_is_list($v)) {
                return '[' . implode(',', array_map([self::class, 'jsonCanonico'], $v)) . ']';
            }
            $chaves = array_map('strval', array_keys($v));
            sort($chaves, SORT_STRING);
            $partes = [];
            foreach ($chaves as $k) {
                $partes[] = self::jsonTexto($k) . ':' . self::jsonCanonico($v[$k]);
            }
            return '{' . implode(',', $partes) . '}';
        }
        return self::jsonTexto($v);
    }

    private static function jsonTexto(mixed $v): string
    {
        return json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE | JSON_PRESERVE_ZERO_FRACTION) ?: 'null';
    }

    private static function hashPayload(mixed $v): string
    {
        return hash('sha256', self::jsonCanonico($v));
    }

    /** NUL (e UTF-8 inválido) viram U+FFFD. */
    private static function limparTexto(string $s): string
    {
        $s = str_replace("\0", "\u{FFFD}", $s);
        return mb_check_encoding($s, 'UTF-8') ? $s : mb_convert_encoding($s, 'UTF-8', 'UTF-8');
    }

    private static function motivoDeValidacao(array $erros): string
    {
        return 'dados inválidos: ' . implode('; ', array_map(
            static fn ($e) => ($e['campo'] === '' ? '(venda)' : $e['campo']) . ': ' . $e['mensagem'],
            $erros,
        ));
    }

    /** Campos de operacao_recebida extraídos de um payload qualquer, sem nunca estourar tipo/limite do banco. */
    private static function camposSeguros(mixed $bruto): array
    {
        $o = is_array($bruto) ? $bruto : [];
        $inteiro = static fn ($x, int $max) => is_int($x) && $x > 0 && $x <= $max ? $x : null;
        $ocorridoEm = null;
        $c = $o['criadaEm'] ?? null;
        if (is_string($c) && preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/', $c)) {
            $d = Util::instante($c);
            // DATETIME do MySQL só aceita os anos 1000–9999 com segurança.
            if ($d !== null && (int) $d->format('Y') >= 1000 && (int) $d->format('Y') <= 9999) {
                $ocorridoEm = $d;
            }
        }
        return [
            'sequencia' => $inteiro($o['sequencia'] ?? null, D::MAX_SEGURO),
            'versaoSchema' => $inteiro($o['versaoSchema'] ?? null, self::MAX_INTEGER) ?? 1,
            'ocorridoEm' => $ocorridoEm,
        ];
    }

    private static function ordenarConflitos(array $c): array
    {
        usort($c, static fn ($a, $b) => strcmp($a['tipo'], $b['tipo']) ?: strcmp($a['descricao'], $b['descricao']));
        return array_values($c);
    }

    private static function registrarConflito(Banco $tx, ?string $vendaId, array $c, ?string $payload = null, ?string $hash = null): void
    {
        $tx->executar(
            "INSERT INTO conflito (id, tipo, referencia_tipo, referencia_id, descricao, payload, hash_payload)
             VALUES (?, ?, 'VENDA', ?, ?, ?, ?)",
            [Util::uuidv7(), $c['tipo'], $vendaId, $c['descricao'], $payload, $hash],
        );
    }

    /** Conflito com payload, sem empilhar repetidos quando o caixa reenvia a mesma coisa. */
    private static function registrarConflitoUnico(Banco $db, ?string $vendaId, array $c, mixed $bruto, string $hash): void
    {
        $ja = $db->uma(
            'SELECT 1 AS x FROM conflito WHERE referencia_id <=> ? AND tipo = ? AND hash_payload = ? AND descricao = ?',
            [$vendaId, $c['tipo'], $hash, $c['descricao']],
        );
        if ($ja === null) {
            self::registrarConflito($db, $vendaId, $c, Estoque::paraJson($bruto), $hash);
        }
    }

    /** Atualiza a última sequência do caixa (doc 11 §11.4). Lacuna e sequência repetida/regressiva viram conflito. */
    private static function conferirSequencia(Banco $tx, string $dispositivoId, int $sequencia): array
    {
        $d = $tx->uma('SELECT ultima_sequencia_recebida AS ultima FROM dispositivo WHERE id = ? FOR UPDATE', [$dispositivoId]);
        $ultima = (int) Util::num($d['ultima'] ?? 0);
        $tx->executar(
            'UPDATE dispositivo SET ultima_sequencia_recebida = GREATEST(ultima_sequencia_recebida, ?), ultimo_contato_em = NOW(3) WHERE id = ?',
            [$sequencia, $dispositivoId],
        );
        if ($sequencia <= $ultima) {
            return [[
                'tipo' => 'SEQUENCIA_REGRESSIVA',
                'descricao' => "caixa {$dispositivoId}: venda nova com sequência {$sequencia}, mas já tinha recebido até {$ultima}",
            ]];
        }
        if ($sequencia > $ultima + 1) {
            return [['tipo' => 'LACUNA_SEQUENCIA', 'descricao' => "caixa {$dispositivoId}: esperava sequência " . ($ultima + 1) . ", recebeu {$sequencia}"]];
        }
        return [];
    }

    // ------------------------------------------------------------------ fluxo

    /** Resultado de uma operação já recebida antes (idempotência), ou null se o id é novo. */
    private static function resultadoExistente(Banco $db, array $r, array $lote): ?array
    {
        $op = $db->uma('SELECT resultado, motivo, hash_payload, dispositivo_id FROM operacao_recebida WHERE id = ?', [$r['idDb']]);
        if ($op === null) {
            return null;
        }
        $total = 0;
        if ($op['resultado'] === 'APLICADA') {
            $v = $db->uma('SELECT total_centavos AS t FROM venda WHERE id = ?', [$r['idDb']]);
            if ($v === null) {
                throw new ErroIntegridade("operação {$r['id']} consta como APLICADA, mas a venda não está gravada");
            }
            $total = (int) Util::num($v['t']);
        }
        if ($op['hash_payload'] !== $r['hash'] || strtolower((string) $op['dispositivo_id']) !== $lote['dispositivoId']) {
            $conflito = [
                'tipo' => 'PAYLOAD_DIVERGENTE',
                'descricao' => self::MOTIVO_DIVERGENTE . ": original hash {$op['hash_payload']} (caixa {$op['dispositivo_id']}); "
                    . "recebido hash {$r['hash']} (caixa {$lote['dispositivoId']})",
            ];
            self::registrarConflitoUnico($db, $r['idDb'], $conflito, $r['bruto'], $r['hash']);
            $lote['app']->log("aviso: venda {$r['id']}: {$conflito['descricao']}");
            if ($op['resultado'] === 'APLICADA') {
                return ['id' => $r['id'], 'status' => 'JA_APLICADA', 'totalCentavos' => $total, 'conflitos' => [$conflito]];
            }
            return ['id' => $r['id'], 'status' => 'REJEITADA', 'motivo' => self::MOTIVO_DIVERGENTE, 'conflitos' => [$conflito]];
        }
        $conflitos = self::ordenarConflitos(array_map(
            static fn ($c) => ['tipo' => $c['tipo'], 'descricao' => $c['descricao']],
            $db->query("SELECT tipo, descricao FROM conflito WHERE referencia_id = ? AND tipo <> 'PAYLOAD_DIVERGENTE'", [$r['idDb']]),
        ));
        return $op['resultado'] === 'REJEITADA'
            ? ['id' => $r['id'], 'status' => 'REJEITADA', 'motivo' => $op['motivo'] ?? 'rejeitada', 'conflitos' => $conflitos]
            : ['id' => $r['id'], 'status' => 'JA_APLICADA', 'totalCentavos' => $total, 'conflitos' => $conflitos];
    }

    private static function aplicarVenda(Banco $tx, array $v, array $r, array $lote): array
    {
        $conflitos = [];
        $dispositivoId = $lote['dispositivoId'];
        $vendaId = $r['idDb'];
        $criadaEm = Util::instante($v['criadaEm']);
        if ($criadaEm === null) {
            throw new ErroValorInvalido('criadaEm: data e hora inválidas');
        }

        // Reserva o id (PK) antes de tudo: duas sincronizações simultâneas da mesma venda não aplicam duas vezes.
        $tx->executar(
            "INSERT INTO operacao_recebida (id, dispositivo_id, sequencia, tipo, versao_schema, ocorrido_em, resultado, hash_payload,
                                            sincronizado_por_usuario_id)
             VALUES (?, ?, ?, 'VENDA_CONCLUIDA', ?, ?, 'APLICADA', ?, ?)",
            [$vendaId, $dispositivoId, $v['sequencia'], $v['versaoSchema'] ?? 1, $criadaEm, $r['hash'], $lote['usuario']['id']],
        );

        // Autoria: quem fez a venda no caixa (pode já estar desativado — a venda é um fato); sem usuarioId, quem sincroniza.
        $vendedor = ['id' => $lote['usuario']['id'], 'perfil' => $lote['usuario']['perfil']];
        if (!empty($v['usuarioId'])) {
            $u = $tx->uma('SELECT id, perfil FROM usuario WHERE id = ?', [strtolower($v['usuarioId'])]);
            if ($u === null) {
                throw new ErroValorInvalido("usuário {$v['usuarioId']} (quem fez a venda) não existe");
            }
            $vendedor = $u;
        }
        if (!Permissoes::pode($vendedor['perfil'], 'venda.registrar')) {
            $conflitos[] = [
                'tipo' => 'AUTORIA_INVALIDA',
                'descricao' => "venda atribuída a usuário sem permissão de vender (perfil {$vendedor['perfil']})",
            ];
        }
        // Venda em nome de outra pessoa (o caixa offline pode trocar de operador): aceita, mas a loja confere quando
        // quem sincroniza não é ADMIN — senão o OPERADOR "vende como a ADMIN" sem rastro (achado infra-01).
        $sincronizador = $lote['usuario'];
        $outraPessoa = strtolower((string) $vendedor['id']) !== strtolower((string) $sincronizador['id']);
        if ($outraPessoa && !in_array($sincronizador['perfil'], self::PERFIS_SINCRONIZAM_POR_OUTROS, true)) {
            $conflitos[] = [
                'tipo' => 'AUTORIA_DIFERENTE',
                'descricao' => "venda em nome de outro usuário enviada por {$sincronizador['nome']} (perfil {$sincronizador['perfil']})",
            ];
        }

        $ids = array_values(array_unique(array_map(static fn ($i) => strtolower($i['produtoId']), $v['itens'])));
        $marcas = implode(',', array_fill(0, count($ids), '?'));
        $produtos = [];
        foreach ($tx->query("SELECT id, nome, unidade, codigo_curto, preco_centavos FROM produto WHERE id IN ({$marcas})", $ids) as $p) {
            $produtos[strtolower($p['id'])] = $p;
        }
        $itens = [];
        foreach ($v['itens'] as $n => $i) {
            $p = $produtos[strtolower($i['produtoId'])] ?? null;
            $num = $n + 1;
            if ($p === null) {
                throw new ErroValorInvalido("item {$num}: produto {$i['produtoId']} não existe");
            }
            // Cadastro corrompido não é culpa da venda: erro interno (o caixa reenvia), sem rejeição permanente.
            if (!D::ehUnidade((string) $p['unidade'])) {
                throw new ErroIntegridade("item {$num}: unidade desconhecida no produto {$p['nome']} ({$p['unidade']})");
            }
            try {
                D::totalItem(['unidade' => $p['unidade'], 'quantidadeMilesimos' => $i['quantidadeMilesimos'], 'precoUnitarioCentavos' => $i['precoUnitarioCentavos']]);
            } catch (ErroValorInvalido $e) {
                throw new ErroValorInvalido("item {$num} ({$p['nome']}): {$e->getMessage()}");
            }
            $itens[] = $i + ['produtoIdDb' => strtolower($p['id']), 'produto' => $p, 'unidade' => $p['unidade']];
        }

        $clienteId = !empty($v['clienteId']) ? strtolower($v['clienteId']) : null;
        if ($clienteId !== null && $tx->uma('SELECT id FROM cliente WHERE id = ?', [$clienteId]) === null) {
            throw new ErroValorInvalido("cliente {$v['clienteId']} não existe");
        }

        // O total mostrado no caixa precisa bater com o cálculo do servidor (mesmas regras do domínio).
        $subtotal = 0;
        foreach ($itens as $i) {
            $subtotal += D::totalItem($i);
        }
        // Teto no TOTAL (cada linha no teto ainda somava trilhões e quebrava os relatórios — injecao-02-bypass).
        if ($subtotal > Tetos::MAX_CENTAVOS) {
            throw new ErroValorInvalido('total da venda acima do limite (R$ 100 milhões); confira as quantidades e os preços');
        }
        $desconto = $v['descontoCentavos'] ?? 0;
        $esperado = $subtotal - $desconto;
        if ($v['totalCentavos'] !== $esperado) {
            throw new ErroValorInvalido("total informado pelo caixa ({$v['totalCentavos']}) diferente do calculado ({$esperado})");
        }
        // O desconto já foi dado no balcão: a permissão vira conflito, não rejeição. PROVISÓRIO: Q-020.
        $calc = D::calcularVenda($itens, $desconto, $v['pagamentos'], $clienteId, true);
        // Confere o perfil de quem vendeu E, se for outra pessoa, o de quem sincroniza (infra-01).
        $semPermissao = null;
        if (!Permissoes::pode($vendedor['perfil'], 'venda.desconto')) {
            $semPermissao = $vendedor['perfil'];
        } elseif ($outraPessoa && !Permissoes::pode($sincronizador['perfil'], 'venda.desconto')) {
            $semPermissao = $sincronizador['perfil'];
        }
        if ($calc['descontoCentavos'] > 0 && $semPermissao !== null) {
            $conflitos[] = [
                'tipo' => 'DESCONTO_SEM_PERMISSAO',
                'descricao' => "desconto de {$calc['descontoCentavos']} centavos dado por usuário sem permissão (perfil {$semPermissao})",
            ];
        }

        array_push($conflitos, ...self::conferirSequencia($tx, $dispositivoId, $v['sequencia']));
        // Venda guarda a data do caixa; estoque e fiado nunca ficam no futuro (usam a hora do servidor nesse caso).
        // Data no futuro além da tolerância (achado injecao-03-futuro: 9999-12-31 sumia do caixa e dos relatórios):
        // a venda é gravada com a hora do servidor; a data que o caixa mandou fica no conflito RELOGIO_DIVERGENTE.
        $agora = Util::agora();
        $msCaixa = (int) $criadaEm->format('Uv');
        $msAgora = (int) $agora->format('Uv');
        $criadaEmGravada = $criadaEm;
        if ($msCaixa > $msAgora + self::TOLERANCIA_RELOGIO_MS) {
            $criadaEmGravada = $agora;
            $conflitos[] = [
                'tipo' => 'RELOGIO_DIVERGENTE',
                'descricao' => "venda com data no futuro ({$v['criadaEm']}); gravada com a hora do servidor; confira o relógio do caixa",
            ];
        }
        if ($msCaixa < $msAgora - self::MAX_RETROACAO_MS) {
            $conflitos[] = [
                'tipo' => 'DATA_RETROATIVA',
                'descricao' => "venda com data antiga ({$v['criadaEm']}), mais de 7 dias antes do envio; confira (fiado e estoque usam essa data)",
            ];
        }
        $ocorridoEm = $msCaixa <= $msAgora ? $criadaEm : null; // null → NOW(3) do servidor

        $tx->executar(
            "INSERT INTO venda (id, canal, dispositivo_id, sequencia, usuario_id, cliente_id, subtotal_centavos, desconto_centavos,
                                total_centavos, troco_centavos, observacao, criada_em, sincronizado_por_usuario_id)
             VALUES (?, 'BALCAO', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                $vendaId, $dispositivoId, $v['sequencia'], $vendedor['id'], $clienteId, $calc['subtotalCentavos'],
                $calc['descontoCentavos'], $calc['totalCentavos'], $calc['trocoCentavos'], $v['observacao'] ?? null, $criadaEmGravada,
                $sincronizador['id'],
            ],
        );

        foreach ($itens as $n => $i) {
            $precoCadastro = (int) Util::num($i['produto']['preco_centavos']);
            $tx->executar(
                'INSERT INTO item_venda (id, venda_id, ordem, produto_id, nome_snapshot, unidade_snapshot, codigo_curto_snapshot,
                                         quantidade_milesimos, preco_unitario_centavos, preco_cadastro_centavos, subtotal_centavos,
                                         codigo_lido, origem_peso)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [
                    Util::uuidv7(), $vendaId, $n + 1, $i['produtoIdDb'], $i['produto']['nome'], $i['unidade'], $i['produto']['codigo_curto'],
                    $i['quantidadeMilesimos'], $i['precoUnitarioCentavos'], $precoCadastro, $calc['subtotaisItens'][$n],
                    $i['codigoLido'] ?? null, $i['origemPeso'] ?? null,
                ],
            );
            if ($i['precoUnitarioCentavos'] !== $precoCadastro) {
                $conflitos[] = [
                    'tipo' => 'PRECO_DIVERGENTE',
                    'descricao' => "{$i['produto']['nome']}: vendido a {$i['precoUnitarioCentavos']} centavos, cadastro atual {$precoCadastro}",
                ];
            }
        }

        // Baixa o estoque sempre em ordem de produto_id: transações simultâneas travam saldo_estoque na mesma ordem.
        $porProduto = $itens;
        usort($porProduto, static fn ($a, $b) => strcmp($a['produtoIdDb'], $b['produtoIdDb']));
        foreach ($porProduto as $i) {
            $saldo = Estoque::aplicarMovimentacao($tx, [
                'produtoId' => $i['produtoIdDb'],
                'tipo' => 'VENDA_BALCAO',
                'deltaMilesimos' => -$i['quantidadeMilesimos'],
                'origemTipo' => 'VENDA',
                'origemId' => $vendaId,
                'usuarioId' => $vendedor['id'],
                'ocorridoEm' => $ocorridoEm,
                'dispositivoId' => $dispositivoId,
                'operacaoId' => $vendaId,
            ]);
            if ($saldo < 0) {
                $conflitos[] = ['tipo' => 'ESTOQUE_NEGATIVO', 'descricao' => "{$i['produto']['nome']}: saldo ficou {$saldo} milésimos"];
            }
        }

        foreach ($v['pagamentos'] as $n => $p) {
            $tx->executar(
                'INSERT INTO pagamento_venda (id, venda_id, ordem, forma, valor_centavos, recebido_centavos, conta_recebimento)
                 VALUES (?, ?, ?, ?, ?, ?, ?)',
                [Util::uuidv7(), $vendaId, $n + 1, $p['forma'], $p['valorCentavos'], $p['recebidoCentavos'] ?? null, $p['contaRecebimento'] ?? null],
            );
        }

        // Fiado no balcão → DÉBITO no livro do fiado, ligado à venda. PROVISÓRIO: Q-012.
        if ($calc['fiadoCentavos'] > 0 && $clienteId !== null) {
            $tx->executar(
                "INSERT INTO lancamento_fiado (id, cliente_id, tipo, valor_centavos, descricao, venda_id, usuario_id,
                                               dispositivo_id, operacao_id, ocorrido_em, sincronizado_por_usuario_id)
                 VALUES (?, ?, 'DEBITO', ?, ?, ?, ?, ?, ?, COALESCE(?, NOW(3)), ?)",
                [
                    Util::uuidv7(), $clienteId, $calc['fiadoCentavos'], "Venda no balcão nº {$v['sequencia']}", $vendaId,
                    $vendedor['id'], $dispositivoId, $vendaId, $ocorridoEm, $sincronizador['id'],
                ],
            );
        }

        foreach ($conflitos as $c) {
            self::registrarConflito($tx, $vendaId, $c);
        }
        return ['id' => $r['id'], 'status' => 'APLICADA', 'totalCentavos' => $calc['totalCentavos'], 'conflitos' => self::ordenarConflitos($conflitos)];
    }

    /** Grava a rejeição com o payload original (operacao_recebida + conflito OPERACAO_REJEITADA). */
    private static function registrarRejeicao(Banco $tx, array $r, array $lote, string $motivo, bool $conferirSeq): array
    {
        $campos = self::camposSeguros($r['bruto']);
        $motivo = self::limparTexto($motivo);
        $tx->executar(
            "INSERT INTO operacao_recebida (id, dispositivo_id, sequencia, tipo, versao_schema, ocorrido_em, resultado, motivo,
                                            hash_payload, payload)
             VALUES (?, ?, ?, 'VENDA_CONCLUIDA', ?, COALESCE(?, NOW(3)), 'REJEITADA', ?, ?, ?)",
            [$r['idDb'], $lote['dispositivoId'], $campos['sequencia'] ?? 0, $campos['versaoSchema'], $campos['ocorridoEm'], $motivo, $r['hash'], Estoque::paraJson($r['bruto'])],
        );
        $conflitos = $conferirSeq && $campos['sequencia'] !== null ? self::conferirSequencia($tx, $lote['dispositivoId'], $campos['sequencia']) : [];
        $qual = $campos['sequencia'] !== null ? "nº {$campos['sequencia']}" : $r['id'];
        $conflitos[] = ['tipo' => 'OPERACAO_REJEITADA', 'descricao' => "venda {$qual} do caixa rejeitada: {$motivo}"];
        foreach ($conflitos as $c) {
            self::registrarConflito($tx, $r['idDb'], $c);
        }
        return ['id' => $r['id'], 'status' => 'REJEITADA', 'motivo' => $motivo, 'conflitos' => self::ordenarConflitos($conflitos)];
    }

    /** Venda sem id válido: o rastro fica em conflito (hash + payload + caixa). */
    private static function rejeitarSemId(Banco $db, mixed $bruto, string $hash, array $lote, string $motivo): array
    {
        $motivo = self::limparTexto($motivo);
        $conflito = [
            'tipo' => 'OPERACAO_REJEITADA',
            'descricao' => "venda sem id válido recebida do caixa {$lote['dispositivoId']} (hash {$hash}): {$motivo}",
        ];
        self::registrarConflitoUnico($db, null, $conflito, $bruto, $hash);
        $lote['app']->log("aviso: venda sem id válido rejeitada (caixa {$lote['dispositivoId']}, hash {$hash}): {$motivo}");
        return ['id' => null, 'status' => 'REJEITADA', 'motivo' => $motivo, 'conflitos' => [$conflito]];
    }

    private static function ehErroDeRegra(\Throwable $e): bool
    {
        return $e instanceof ErroValorInvalido || ($e instanceof ErroHttp && $e->status < 500);
    }

    /** Processa uma venda do lote. Erros transitórios do banco sobem (quem chama re-tenta). */
    private static function sincronizarVenda(Banco $banco, mixed $bruto, array $lote): array
    {
        $hash = self::hashPayload($bruto);
        $idBruto = is_array($bruto) && !array_is_list($bruto) ? ($bruto['id'] ?? null) : null;
        [$ok, $parse] = V::tentar(self::schemaVenda(), $bruto);
        if (!is_string($idBruto) || !preg_match(self::RE_UUID, $idBruto)) {
            return self::rejeitarSemId($banco, $bruto, $hash, $lote, $ok ? 'id inválido' : self::motivoDeValidacao($parse));
        }
        $r = ['id' => $idBruto, 'idDb' => strtolower($idBruto), 'bruto' => $bruto, 'hash' => $hash];

        $existente = self::resultadoExistente($banco, $r, $lote);
        if ($existente !== null) {
            return $existente;
        }

        $rejeitar = static function (string $motivo, bool $conferirSeq) use ($banco, $r, $lote): array {
            try {
                return $banco->transacao(static fn (Banco $tx) => self::registrarRejeicao($tx, $r, $lote, $motivo, $conferirSeq));
            } catch (\Throwable $e) {
                // Outra sincronização gravou a mesma operação ao mesmo tempo: vale o que ficou gravado.
                if (ErrosBanco::classificar($e) === 'DUPLICADO') {
                    $ja = self::resultadoExistente($banco, $r, $lote);
                    if ($ja !== null) {
                        return $ja;
                    }
                    // Chave repetida sem operação gravada: estado inesperado. Nunca relança cru (viraria 409 e pausaria o caixa).
                    throw new ErroIntegridade("rejeição da venda {$r['id']} colidiu (chave repetida) sem operação gravada", 0, $e);
                }
                throw $e;
            }
        };

        if (!$ok) {
            return $rejeitar(self::motivoDeValidacao($parse), false);
        }
        $v = $parse;

        try {
            return $banco->transacao(static fn (Banco $tx) => self::aplicarVenda($tx, $v, $r, $lote));
        } catch (\Throwable $e) {
            if (self::ehErroDeRegra($e)) {
                return $rejeitar($e->getMessage(), true);
            }
            $classe = ErrosBanco::classificar($e);
            if ($classe === 'DUPLICADO') {
                $ja = self::resultadoExistente($banco, $r, $lote);
                if ($ja !== null) {
                    return $ja;
                }
            }
            if ($classe === 'DADOS' || $classe === 'DUPLICADO') {
                $codigo = ErrosBanco::codigo($e);
                $motivo = "erro ao gravar (código do banco {$codigo})";
                $lote['app']->log("aviso: venda {$r['id']} rejeitada: {$motivo}", $e);
                return $rejeitar($motivo, true);
            }
            throw $e;
        }
    }

    /** Re-tenta diante de erro transitório do banco; persistindo, o erro sobe (App → 503 "reenvie"). */
    private static function comRetentativas(App $app, callable $fn): mixed
    {
        for ($tentativa = 1; ; $tentativa++) {
            try {
                return $fn();
            } catch (\Throwable $e) {
                if (ErrosBanco::classificar($e) !== 'TRANSITORIO' || $tentativa >= self::MAX_TENTATIVAS) {
                    throw $e;
                }
                $app->log('aviso: erro transitório do banco (código ' . ErrosBanco::codigo($e) . "); tentativa {$tentativa} de " . self::MAX_TENTATIVAS . ', tentando de novo', $e);
                usleep(self::ESPERA_US * $tentativa);
            }
        }
    }

    /** Rota POST /api/vendas/sincronizar (já com exigir('venda.registrar') feito). */
    public static function sincronizarLote(Req $req, array $usuario, App $app): array
    {
        $d = V::validar(V::object([
            'dispositivoId' => V::string()->uuid(),
            'dispositivoNome' => V::string()->limpo()->trim()->min(1)->max(60)->optional(),
            'vendas' => V::array(V::unknown()->nullable())->min(1)->max(self::MAX_VENDAS_POR_LOTE),
        ]), $req->corpo);
        $lote = ['dispositivoId' => strtolower($d['dispositivoId']), 'usuario' => $usuario, 'app' => $app];
        $banco = $req->banco;
        $nome = $d['dispositivoNome'] ?? null;
        self::comRetentativas($app, static fn () => $banco->executar(
            'INSERT INTO dispositivo (id, nome, ultimo_contato_em) VALUES (?, ?, NOW(3))
             ON DUPLICATE KEY UPDATE ultimo_contato_em = NOW(3), nome = COALESCE(?, nome)',
            [$lote['dispositivoId'], $nome ?? 'Caixa', $nome],
        ));

        // Em ordem: se o banco cair no meio, as anteriores já estão gravadas e o lote responde 503;
        // no reenvio elas voltam como JA_APLICADA. Erro não transitório numa venda: loga e OMITE o resultado dela.
        $resultados = [];
        foreach ($d['vendas'] as $bruto) {
            try {
                $resultados[] = self::comRetentativas($app, static fn () => self::sincronizarVenda($banco, $bruto, $lote));
            } catch (\Throwable $e) {
                if (ErrosBanco::classificar($e) === 'TRANSITORIO') {
                    throw $e;
                }
                $id = is_array($bruto) ? ($bruto['id'] ?? null) : null;
                $vendaId = is_string($id) ? self::limparTexto(mb_substr($id, 0, 100)) : null;
                $app->log(
                    'erro: venda ' . ($vendaId ?? '(sem id)') . " do caixa {$lote['dispositivoId']} não processada por erro interno; "
                    . 'omitida da resposta (o caixa reenvia)',
                    $e,
                );
            }
        }
        return ['resultados' => $resultados];
    }
}
