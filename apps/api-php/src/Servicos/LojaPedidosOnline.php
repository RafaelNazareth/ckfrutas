<?php
declare(strict_types=1);

namespace Frutas\Servicos;

use Frutas\Dominio\LojaPedido as D;
use Frutas\Nucleo\Banco;
use Frutas\Nucleo\ErroHttp;
use Frutas\Nucleo\ErroIntegridade;
use Frutas\Nucleo\ErrosBanco;
use Frutas\Nucleo\ErroValorInvalido;
use Frutas\Nucleo\Limites;
use Frutas\Nucleo\Util;
use Frutas\Pagamento\LojaGateway;

/**
 * Pedidos da loja online (site) — cópia de apps/api/src/pedidosOnline.ts (ver os comentários de lá).
 * pedido → RESERVA (saldo_estoque.reservado_milesimos) → pagamento confirmado NO GATEWAY → BAIXA (VENDA_ONLINE)
 * → a loja separa → entrega/retirada. Travas: pedido_online primeiro, depois saldo_estoque em ordem de produto_id.
 * O pedido pago NÃO vira linha em `venda` (mesma decisão do Node).
 *
 * Expiração "preguiçosa" (ao criar pedido, ler catálogo/pedido e listar o painel) + ferramentas/expirar-reservas.php
 * para o cron do cPanel.
 */
final class LojaPedidosOnline
{
    /** Quanto do corpo do aviso do gateway fica guardado em evento_gateway (o resto é descartado). */
    private const MAX_PAYLOAD_AVISO = 4000; // bytes
    private const MAX_AVISOS_POR_COBRANCA = 20; // por 10 min

    public const ORIGEM_PEDIDO = 'PEDIDO_ONLINE';

    /**
     * Freios do pedido público (achados loja-01 e loja-01-residual, 17/12/2026). Tudo conferido e anotado DENTRO da
     * transação que cria o pedido, com a trava 'pedido-online' (migração 018): pedidos em rajada não furam o limite.
     * - Pedidos NOVOS por endereço (IP) por hora. PROVISÓRIO: Q-045.
     * - Pedidos AGUARDANDO_PAGAMENTO ao mesmo tempo por endereço e por telefone: sem isso um único endereço mantinha o
     *   catálogo esgotado para sempre (10 pedidos/h × 60 min de reserva). PROVISÓRIO: Q-046.
     * - Endereço = Util::chaveIp (IPv6 agrupado no /64; achado loja-01-residual-2).
     * - Telefone (achado loja-01-dos-telefone): o telefone não é conferido, então um anônimo que soubesse o número de um
     *   cliente o trancava com 2 pedidos. Agora o freio do telefone só conta pedidos abertos desse número vindos de
     *   OUTROS endereços, e só barra quando passam de PEDIDOS_ABERTOS_POR_TELEFONE_OUTROS (4); do mesmo endereço vale só
     *   o limite por endereço (2). Trade-off na Q-046.
     */
    public const PEDIDOS_POR_HORA_POR_IP = 10;
    public const PEDIDOS_JANELA_S = 3600;
    public const PEDIDOS_ABERTOS_POR_IP = 2;
    public const PEDIDOS_ABERTOS_POR_TELEFONE_OUTROS = 4;

    private const SELECT_PEDIDO = 'SELECT p.*, u.nome AS cancelado_por_nome, cp.codigo AS cupom_codigo
                                     FROM pedido_online p LEFT JOIN usuario u ON u.id = p.cancelado_por
                                     LEFT JOIN cupom cp ON cp.id = p.cupom_id';

    /** Registro de erro (o serviço não conhece o App): arquivo de log da configuração ou error_log. */
    public static function log(array $config, string $msg, ?\Throwable $e = null): void
    {
        $linha = '[' . gmdate('Y-m-d H:i:s') . '] ' . $msg . ($e ? ' | ' . get_class($e) . ': ' . $e->getMessage() : '');
        if (!empty($config['arquivoLog'])) {
            @file_put_contents($config['arquivoLog'], $linha . PHP_EOL, FILE_APPEND | LOCK_EX);
        } else {
            error_log($linha);
        }
    }

    private static function emLista(array $ids): string
    {
        return implode(', ', array_fill(0, count($ids), '?'));
    }

    // ---------------------------------------------------------------- leitura

    private static function cobrancaDe(array $l): ?array
    {
        $d = $l['cobranca_dados'] ?? null;
        if ($d === null) {
            return null;
        }
        $v = json_decode((string) $d, true);
        return is_array($v) ? $v : null;
    }

    private static function itemPublico(array $i): array
    {
        if (!D::ehUnidade($i['unidade_snapshot'])) {
            throw new ErroIntegridade("item do pedido {$i['pedido_id']} com unidade {$i['unidade_snapshot']}");
        }
        return [
            'produtoId' => $i['produto_id'],
            'nome' => $i['nome_snapshot'],
            'icone' => $i['icone_snapshot'],
            'fotoUrl' => Fotos::urlDaLinha($i['foto_url_tela']),
            'unidade' => $i['unidade_snapshot'],
            'quantidadeMilesimos' => (int) $i['quantidade_milesimos'],
            'precoUnitarioCentavos' => (int) $i['preco_unitario_centavos'],
            'totalCentavos' => (int) $i['subtotal_centavos'],
        ];
    }

    private static function pedidoPublico(array $l, array $itens): array
    {
        $its = array_map([self::class, 'itemPublico'], $itens);
        $porPeso = false;
        foreach ($its as $i) {
            $porPeso = $porPeso || D::fracionavel($i['unidade']);
        }
        return [
            'codigo' => $l['id'],
            'numero' => (int) $l['numero'],
            'criadoEm' => $l['criado_em'],
            'status' => $l['status'],
            'cliente' => ['nome' => $l['cliente_nome']],
            'entrega' => ['tipo' => $l['entrega_tipo'], 'endereco' => $l['entrega_endereco'], 'taxaCentavos' => (int) $l['taxa_entrega_centavos']],
            'pagamento' => $l['pagamento'],
            'itens' => $its,
            'subtotalCentavos' => (int) $l['subtotal_centavos'],
            'descontoCentavos' => (int) $l['desconto_centavos'],
            'cupom' => $l['cupom_codigo'],
            'totalCentavos' => (int) $l['total_centavos'],
            'temItemPorPeso' => $porPeso,
            'reservaAte' => D::reservaAtiva($l['status']) ? $l['reserva_ate'] : null,
        ];
    }

    private static function pedidoPainel(array $l, array $itens, array $eventos): array
    {
        $c = self::cobrancaDe($l);
        $manual = $c !== null && ($c['tipo'] ?? null) === 'PIX' && ($c['confirmacaoManual'] ?? null) === true;
        $r = ['id' => $l['id']] + self::pedidoPublico($l, $itens);
        $r['cliente'] = ['nome' => $l['cliente_nome'], 'telefone' => $l['cliente_telefone']];
        $r['rotuloStatus'] = D::ROTULO_STATUS[$l['status']];
        $r['observacao'] = $l['observacao'];
        $r['pagoEm'] = $l['pago_em'] ?: null;
        $r['atualizadoEm'] = $l['atualizado_em'];
        $r['estornoPendente'] = (bool) $l['estorno_pendente'];
        $r['cancelamento'] = $l['cancelado_em']
            ? ['motivo' => $l['cancelado_motivo'], 'por' => $l['cancelado_por_nome'], 'em' => $l['cancelado_em']]
            : null;
        $r['cobranca'] = [
            'gateway' => $l['gateway'],
            'id' => $l['cobranca_id'],
            'simulada' => (bool) ($c['simulada'] ?? false),
            'confirmacaoManual' => $manual,
        ];
        $r['podeConfirmarPagamento'] = $manual && ($l['status'] === 'AGUARDANDO_PAGAMENTO' || $l['status'] === 'EXPIRADO');
        $r['proximosStatus'] = D::proximosStatusDaLoja($l['status'], $l['entrega_tipo']);
        $r['eventos'] = array_map(static fn ($e) => [
            'de' => $e['de'],
            'para' => $e['para'],
            'quem' => $e['origem'] === 'USUARIO' ? ($e['usuario_nome'] ?? 'usuário') : $e['origem'],
            'quando' => $e['quando'],
            'detalhe' => $e['detalhe'],
        ], $eventos);
        return $r;
    }

    private static function linhaPedido(Banco $db, string $id): ?array
    {
        return $db->uma(self::SELECT_PEDIDO . ' WHERE p.id = ?', [$id]);
    }

    private static function itensDe(Banco $db, array $ids): array
    {
        if (!$ids) {
            return [];
        }
        return $db->query(
            'SELECT i.*, ' . Fotos::sql('p') . ' AS foto_url_tela
               FROM item_pedido_online i LEFT JOIN produto p ON p.id = i.produto_id
              WHERE i.pedido_id IN (' . self::emLista($ids) . ') ORDER BY i.pedido_id, i.ordem',
            array_values($ids),
        );
    }

    private static function eventosDe(Banco $db, array $ids): array
    {
        if (!$ids) {
            return [];
        }
        return $db->query(
            'SELECT e.pedido_id, e.de, e.para, e.origem, u.nome AS usuario_nome, e.quando, e.detalhe
               FROM evento_pedido_online e LEFT JOIN usuario u ON u.id = e.usuario_id
              WHERE e.pedido_id IN (' . self::emLista($ids) . ') ORDER BY e.quando, e.id',
            array_values($ids),
        );
    }

    /** @return array{pedido:array, cobranca:?array}|null */
    public static function buscarPedidoPublico(Banco $db, string $codigo): ?array
    {
        $l = self::linhaPedido($db, $codigo);
        if ($l === null) {
            return null;
        }
        return ['pedido' => self::pedidoPublico($l, self::itensDe($db, [$l['id']])), 'cobranca' => self::cobrancaDe($l)];
    }

    public static function buscarPedidoPainel(Banco $db, string $id): array
    {
        $l = self::linhaPedido($db, $id);
        if ($l === null) {
            throw new ErroHttp(404, 'pedido não encontrado');
        }
        return self::pedidoPainel($l, self::itensDe($db, [$id]), self::eventosDe($db, [$id]));
    }

    /** @param array{status?:string, desde?:\DateTimeInterface} $filtro */
    public static function listarPedidosPainel(Banco $db, array $filtro): array
    {
        $linhas = $db->query(
            self::SELECT_PEDIDO . '
              WHERE (? IS NULL OR p.status = ?) AND (? IS NULL OR p.criado_em >= ?)
              ORDER BY p.criado_em DESC, p.numero DESC
              LIMIT 200',
            [$filtro['status'] ?? null, $filtro['status'] ?? null, $filtro['desde'] ?? null, $filtro['desde'] ?? null],
        );
        $ids = array_column($linhas, 'id');
        $itens = [];
        foreach (self::itensDe($db, $ids) as $i) {
            $itens[$i['pedido_id']][] = $i;
        }
        $eventos = [];
        foreach (self::eventosDe($db, $ids) as $e) {
            $eventos[$e['pedido_id']][] = $e;
        }
        return array_map(static fn ($l) => self::pedidoPainel($l, $itens[$l['id']] ?? [], $eventos[$l['id']] ?? []), $linhas);
    }

    public static function resumoPedidos(Banco $db): array
    {
        $porStatus = array_fill_keys(D::STATUS, 0);
        foreach ($db->query('SELECT status, COUNT(*) AS n FROM pedido_online GROUP BY status') as $l) {
            $porStatus[$l['status']] = (int) $l['n'];
        }
        $hoje = Util::dataLocal(Util::agora());
        $baixados = array_values(array_filter(D::STATUS, [D::class, 'estoqueBaixado']));
        $h = $db->uma(
            'SELECT COUNT(*) AS n, COALESCE(SUM(total_centavos), 0) AS total FROM pedido_online
              WHERE pago_em IS NOT NULL AND status IN (' . self::emLista($baixados) . ')
                AND pago_em >= ? AND pago_em < ?',
            [...$baixados, Util::inicioDoDiaUtc($hoje), Util::inicioDoDiaUtc(Util::somarDias($hoje, 1))],
        );
        return [
            'porStatus' => $porStatus,
            'novosASeparar' => $porStatus['PAGO'],
            'quantidadePagosHoje' => (int) ($h['n'] ?? 0),
            'totalPagoHojeCentavos' => (int) ($h['total'] ?? 0),
        ];
    }

    // ---------------------------------------------------------------- escrita (auxiliares)

    /** @param array{origem:string, usuarioId?:string} $quem */
    private static function registrarEvento(Banco $tx, string $pedidoId, ?string $de, string $para, array $quem, ?string $detalhe = null): void
    {
        $tx->executar(
            'INSERT INTO evento_pedido_online (id, pedido_id, de, para, origem, usuario_id, detalhe, quando) VALUES (?, ?, ?, ?, ?, ?, ?, NOW(3))',
            [Util::uuidv7(), $pedidoId, $de, $para, $quem['origem'], $quem['origem'] === 'USUARIO' ? $quem['usuarioId'] : null, $detalhe],
        );
    }

    private static function itensParaEstoque(Banco $tx, string $pedidoId): array
    {
        return $tx->query(
            'SELECT produto_id, quantidade_milesimos, nome_snapshot FROM item_pedido_online WHERE pedido_id = ? ORDER BY produto_id, ordem',
            [$pedidoId],
        );
    }

    /** Soma (+1) ou devolve (−1) a reserva. Nunca deixa o reservado negativo. */
    private static function ajustarReservado(Banco $tx, array $itens, int $sinal): void
    {
        usort($itens, static fn ($a, $b) => strcmp($a['produto_id'], $b['produto_id']));
        foreach ($itens as $i) {
            $tx->executar(
                'UPDATE saldo_estoque SET reservado_milesimos = GREATEST(0, reservado_milesimos + ?), atualizado_em = NOW(3) WHERE produto_id = ?',
                [$sinal * (int) $i['quantidade_milesimos'], $i['produto_id']],
            );
        }
    }

    private static function registrarConflitoPedido(Banco $tx, string $pedidoId, string $tipo, string $descricao): void
    {
        $tx->executar(
            'INSERT INTO conflito (id, tipo, referencia_tipo, referencia_id, descricao) VALUES (?, ?, ?, ?, ?)',
            [Util::uuidv7(), $tipo, self::ORIGEM_PEDIDO, $pedidoId, $descricao],
        );
    }

    // ---------------------------------------------------------------- expiração (preguiçosa)

    /** AGUARDANDO_PAGAMENTO com reserva vencida → EXPIRADO, devolvendo o reservado. Dentro de transação. */
    public static function expirarVencidos(Banco $tx): int
    {
        $vencidos = $tx->query(
            "SELECT id FROM pedido_online WHERE status = 'AGUARDANDO_PAGAMENTO' AND reserva_ate < NOW(3) ORDER BY id FOR UPDATE",
        );
        if (!$vencidos) {
            return 0;
        }
        $ids = array_column($vencidos, 'id');
        $tx->executar(
            "UPDATE pedido_online SET status = 'EXPIRADO', atualizado_em = NOW(3) WHERE status = 'AGUARDANDO_PAGAMENTO' AND id IN (" . self::emLista($ids) . ')',
            $ids,
        );
        $porProduto = $tx->query(
            'SELECT produto_id, SUM(quantidade_milesimos) AS quantidade_milesimos FROM item_pedido_online
              WHERE pedido_id IN (' . self::emLista($ids) . ') GROUP BY produto_id',
            $ids,
        );
        self::ajustarReservado($tx, $porProduto, -1);
        foreach ($ids as $id) {
            self::registrarEvento($tx, $id, 'AGUARDANDO_PAGAMENTO', 'EXPIRADO', ['origem' => 'SISTEMA'], 'reserva venceu sem pagamento; estoque liberado');
        }
        return count($ids);
    }

    public static function expirarReservasVencidas(Banco $banco): int
    {
        $algum = $banco->uma("SELECT 1 AS x FROM pedido_online WHERE status = 'AGUARDANDO_PAGAMENTO' AND reserva_ate < NOW(3) LIMIT 1");
        if ($algum === null) {
            return 0;
        }
        return $banco->transacao(static fn (Banco $tx) => self::expirarVencidos($tx));
    }

    // ---------------------------------------------------------------- criação

    /**
     * POST /api/loja/pedidos. Preço = varejo atual do cadastro (Q-037). Mesma `idempotencia` devolve o já criado.
     * A cobrança é criada DEPOIS do commit. $ip = endereço de quem pede (freios; ver PEDIDOS_*).
     * @return array{tipo:string, pedido?:array, cobranca?:array, indisponiveis?:array}
     */
    public static function criarPedido(Banco $banco, LojaGateway $gateway, array $config, mixed $corpo, string $ip): array
    {
        $novo = D::validarNovoPedido($corpo);
        foreach ($novo['itens'] as $i) {
            if (!D::ehUuid($i['produtoId'])) {
                throw new ErroValorInvalido('produto inválido');
            }
        }
        $existente = self::idPorIdempotencia($banco, $novo['idempotencia'], $novo['cliente']['telefone']);
        if ($existente !== null) {
            return ['tipo' => 'JA_EXISTIA'] + self::comCobranca($banco, $gateway, $config, $existente);
        }
        if (!in_array($novo['pagamento'], Pagamento::formasAceitas($config), true)) {
            throw new ErroValorInvalido(
                $novo['pagamento'] === 'CARTAO' ? 'o cartão ainda não está disponível no site; pague com Pix' : 'forma de pagamento indisponível',
            );
        }
        $cfg = ConfigLoja::ler($banco);
        if ($novo['entrega']['tipo'] === 'ENTREGA' && !$cfg['entregaAtiva']) {
            throw new ErroValorInvalido('a loja não está fazendo entrega pelo site no momento; escolha retirar na loja');
        }
        if ($novo['entrega']['tipo'] === 'RETIRADA' && !$cfg['retiradaAtiva']) {
            throw new ErroValorInvalido('a retirada na loja está desligada no momento; escolha entrega');
        }
        try {
            $criado = $banco->transacao(static fn (Banco $tx) => self::reservarECriar($tx, $gateway, $config, $novo, $cfg, $ip));
        } catch (\PDOException $e) {
            // Mesmo pedido enviado duas vezes ao mesmo tempo: o segundo cai na UNIQUE da idempotência.
            if (ErrosBanco::codigo($e) !== 1062) {
                throw $e;
            }
            $id = self::idPorIdempotencia($banco, $novo['idempotencia'], $novo['cliente']['telefone']);
            if ($id === null) {
                throw $e;
            }
            return ['tipo' => 'JA_EXISTIA'] + self::comCobranca($banco, $gateway, $config, $id);
        }
        if (isset($criado['indisponiveis'])) {
            return ['tipo' => 'INDISPONIVEL', 'indisponiveis' => $criado['indisponiveis']];
        }
        return ['tipo' => 'CRIADO'] + self::comCobranca($banco, $gateway, $config, $criado['id']);
    }

    /**
     * Pedido já criado com essa chave. A chave sozinha não basta para devolver nome, endereço e código secreto:
     * o telefone também tem que bater, senão 409 sem dados (achado loja-04).
     */
    private static function idPorIdempotencia(Banco $db, string $idempotencia, string $telefone): ?string
    {
        $l = $db->uma('SELECT id, cliente_telefone FROM pedido_online WHERE idempotencia = ?', [$idempotencia]);
        if ($l === null) {
            return null;
        }
        if (!hash_equals((string) $l['cliente_telefone'], $telefone)) {
            throw new ErroHttp(409, 'este identificador de pedido já foi usado; recarregue a página e tente de novo');
        }
        return $l['id'];
    }

    /**
     * Freios do pedido novo, dentro da transação e com a trava 'pedido-online' já pega (ver PEDIDOS_*).
     * Lança 429 com retry-after. Reenvio do mesmo pedido (idempotência) nem chega aqui.
     */
    private static function frearPedidoNovo(Banco $tx, string $chaveIp, string $telefone): void
    {
        $esperar = (new Limites($tx))->excedido('pedido-ip', $chaveIp, self::PEDIDOS_POR_HORA_POR_IP, self::PEDIDOS_JANELA_S);
        if ($esperar !== null) {
            throw new ErroHttp(429, 'muitos pedidos seguidos deste endereço; tente de novo mais tarde', null, ['retry-after' => (string) $esperar]);
        }
        $porIp = $tx->uma(
            "SELECT COUNT(*) AS n, MIN(reserva_ate) AS vence FROM pedido_online
              WHERE status = 'AGUARDANDO_PAGAMENTO' AND cliente_ip_chave = ?",
            [$chaveIp],
        );
        if ((int) ($porIp['n'] ?? 0) >= self::PEDIDOS_ABERTOS_POR_IP) {
            self::recusarAbertos($porIp, 'já há ' . self::PEDIDOS_ABERTOS_POR_IP . ' pedidos deste endereço aguardando pagamento');
        }
        // Só os pedidos do número vindos de OUTROS endereços (ou sem endereço registrado) contam aqui.
        $porTelefone = $tx->uma(
            "SELECT COUNT(*) AS n, MIN(reserva_ate) AS vence FROM pedido_online
              WHERE status = 'AGUARDANDO_PAGAMENTO' AND cliente_telefone = ? AND NOT (cliente_ip_chave <=> ?)",
            [$telefone, $chaveIp],
        );
        if ((int) ($porTelefone['n'] ?? 0) > self::PEDIDOS_ABERTOS_POR_TELEFONE_OUTROS) {
            self::recusarAbertos($porTelefone, 'já há muitos pedidos deste telefone aguardando pagamento');
        }
    }

    private static function recusarAbertos(?array $l, string $quantos): never
    {
        $vence = ($l['vence'] ?? null) !== null ? strtotime((string) $l['vence']) : false;
        $segundos = $vence !== false ? max(1, (int) ceil($vence - microtime(true))) : 60;
        throw new ErroHttp(429, "{$quantos}; pague um deles ou espere a reserva vencer", null, ['retry-after' => (string) $segundos]);
    }

    private static function reservarECriar(Banco $tx, LojaGateway $gateway, array $config, array $novo, array $cfg, string $ip): array
    {
        // Trava única da criação de pedidos do site: checar os freios e anotar o pedido não podem se intercalar.
        $tx->uma("SELECT nome FROM trava WHERE nome = 'pedido-online' FOR UPDATE");
        self::expirarVencidos($tx);
        $chaveIp = Util::chaveIp($ip);
        self::frearPedidoNovo($tx, $chaveIp, $novo['cliente']['telefone']);
        $ids = array_values(array_unique(array_map(static fn ($i) => strtolower($i['produtoId']), $novo['itens'])));
        sort($ids, SORT_STRING);
        // Garante a linha de saldo (produto sem nenhuma movimentação) para poder travá-la.
        $tx->executar(
            'INSERT INTO saldo_estoque (produto_id) SELECT id FROM produto WHERE id IN (' . self::emLista($ids) . ')
             ON DUPLICATE KEY UPDATE produto_id = saldo_estoque.produto_id',
            $ids,
        );
        $linhas = $tx->query(
            'SELECT p.id, p.nome, p.unidade, p.icone, p.preco_centavos, p.ativo, p.vendido_online, p.esgotado_manual,
                    p.margem_seguranca_milesimos, s.quantidade_milesimos AS saldo, s.reservado_milesimos AS reservado
               FROM saldo_estoque s JOIN produto p ON p.id = s.produto_id
              WHERE s.produto_id IN (' . self::emLista($ids) . ')
              ORDER BY s.produto_id
              FOR UPDATE',
            $ids,
        );
        $porId = [];
        foreach ($linhas as $l) {
            $porId[strtolower($l['id'])] = $l;
        }
        // 1º a quantidade (400), depois a disponibilidade (409).
        $itens = [];
        foreach ($novo['itens'] as $i) {
            $p = $porId[strtolower($i['produtoId'])] ?? null;
            if ($p !== null && !D::ehUnidade($p['unidade'])) {
                throw new ErroIntegridade("produto {$p['id']} com unidade desconhecida: {$p['unidade']}");
            }
            if ($p !== null) {
                D::validarQuantidade($p['unidade'], $i['quantidadeMilesimos']);
            }
            $itens[] = ['pedido' => $i, 'produto' => $p];
        }
        // Defesa em profundidade: soma o pedido por produto (a validação já recusa repetidos) antes de comparar com o disponível.
        $somaPorProduto = [];
        foreach ($novo['itens'] as $i) {
            $k = strtolower($i['produtoId']);
            $somaPorProduto[$k] = ($somaPorProduto[$k] ?? 0) + $i['quantidadeMilesimos'];
        }
        $indisponiveis = [];
        foreach ($itens as ['pedido' => $i, 'produto' => $p]) {
            // Além de caber no disponível, um pedido só reserva parte dele (D::reservaMaximaPorPedido, Q-047) e a soma
            // de todas as reservas abertas não passa do teto global do produto (D::cabeNoTetoGlobal, Q-049).
            $quanto = $somaPorProduto[strtolower($i['produtoId'])];
            $falta = $p === null || !$p['ativo'] || !$p['vendido_online']
                || D::reservaMaximaPorPedido(
                    D::situacaoNoSite((int) $p['saldo'], (int) $p['reservado'], (int) $p['margem_seguranca_milesimos'], (bool) $p['esgotado_manual'], (bool) $p['vendido_online'])['disponivel'],
                ) < $quanto
                || !D::cabeNoTetoGlobal((int) $p['saldo'], (int) $p['reservado'], $quanto);
            if ($falta) {
                // Só id e nome: NUNCA saldo, reservado ou margem.
                $indisponiveis[] = ['produtoId' => $i['produtoId'], 'nome' => $p['nome'] ?? null];
            }
        }
        if ($indisponiveis) {
            return ['indisponiveis' => $indisponiveis];
        }
        $calculados = [];
        $subtotal = 0;
        foreach ($itens as ['pedido' => $i, 'produto' => $p]) {
            $preco = (int) $p['preco_centavos'];
            $total = D::totalItem($p['unidade'], $i['quantidadeMilesimos'], $preco);
            $subtotal += $total;
            $calculados[] = ['p' => $p, 'q' => $i['quantidadeMilesimos'], 'preco' => $preco, 'total' => $total];
        }
        if ($subtotal < $cfg['pedidoMinimoCentavos']) {
            throw new ErroValorInvalido('o pedido mínimo do site é ' . Util::formatarReais($cfg['pedidoMinimoCentavos']));
        }
        $cupom = is_string($novo['cupom']) && trim($novo['cupom']) !== '' ? self::descontoDoCupom($tx, $novo['cupom'], $subtotal) : null;
        $desconto = $cupom['descontoCentavos'] ?? 0;
        $taxa = $novo['entrega']['tipo'] === 'ENTREGA' && $cfg['taxaEntregaFixaCentavos'] !== null
            ? (int) $cfg['taxaEntregaFixaCentavos']
            : D::taxaEntregaProvisoria($novo['entrega']['tipo']);
        $id = Util::uuidv7();
        $endereco = $novo['entrega']['tipo'] === 'ENTREGA' ? $novo['entrega']['endereco'] : null;
        $obs = $novo['observacao'] !== null && $novo['observacao'] !== '' ? $novo['observacao'] : null;
        $tx->executar(
            "INSERT INTO pedido_online (id, idempotencia, status, cliente_nome, cliente_telefone, entrega_tipo, entrega_endereco,
                                        taxa_entrega_centavos, pagamento, observacao, subtotal_centavos, total_centavos,
                                        reserva_ate, gateway, cupom_id, desconto_centavos, criado_em, atualizado_em, cliente_ip,
                                        cliente_ip_chave)
             VALUES (?, ?, 'AGUARDANDO_PAGAMENTO', ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(3) + INTERVAL ? MINUTE, ?, ?, ?, NOW(3), NOW(3), ?, ?)",
            [
                $id, $novo['idempotencia'], $novo['cliente']['nome'], $novo['cliente']['telefone'], $novo['entrega']['tipo'], $endereco,
                $taxa, $novo['pagamento'], $obs, $subtotal, $subtotal - $desconto + $taxa,
                Pagamento::prazoReservaMinutos($config), $gateway->nome, $cupom['id'] ?? null, $desconto, mb_substr($ip, 0, 64), $chaveIp,
            ],
        );
        foreach ($calculados as $n => $c) {
            $tx->executar(
                'INSERT INTO item_pedido_online (id, pedido_id, ordem, produto_id, nome_snapshot, unidade_snapshot, icone_snapshot,
                                                 quantidade_milesimos, preco_unitario_centavos, subtotal_centavos)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [Util::uuidv7(), $id, $n + 1, $c['p']['id'], $c['p']['nome'], $c['p']['unidade'], $c['p']['icone'], $c['q'], $c['preco'], $c['total']],
            );
        }
        self::ajustarReservado($tx, array_map(static fn ($c) => ['produto_id' => $c['p']['id'], 'quantidade_milesimos' => $c['q']], $calculados), 1);
        self::registrarEvento($tx, $id, null, 'AGUARDANDO_PAGAMENTO', ['origem' => 'SITE'], 'pedido feito no site; estoque reservado');
        // Conta o pedido no freio por hora na MESMA transação (antes era depois do commit: dava corrida).
        (new Limites($tx))->anotar('pedido-ip', $chaveIp);
        return ['id' => $id];
    }

    // ---------------------------------------------------------------- cupons (doc 32 item K)

    /**
     * Confere o cupom e calcula o desconto. Dentro da transação do pedido, trava a linha do cupom (FOR UPDATE).
     * Uso = pedidos com o cupom que não expiraram nem foram cancelados.
     * @return array{id:string, codigo:string, descricao:?string, descontoCentavos:int}
     */
    public static function descontoDoCupom(Banco $db, string $codigo, int $subtotal, bool $travar = true): array
    {
        $c = $db->uma('SELECT * FROM cupom WHERE codigo = ?' . ($travar ? ' FOR UPDATE' : ''), [D::normalizarCodigoCupom($codigo)]);
        if ($c === null) {
            throw new ErroValorInvalido('cupom não encontrado: confira o código');
        }
        $u = $db->uma("SELECT COUNT(*) AS usos FROM pedido_online WHERE cupom_id = ? AND status NOT IN ('EXPIRADO','CANCELADO')", [$c['id']]);
        $desconto = D::aplicarCupom(
            [
                'tipo' => $c['tipo'],
                'valor' => (int) $c['valor'],
                'pedidoMinimoCentavos' => (int) $c['pedido_minimo_centavos'],
                'validoDe' => $c['valido_de'] === null ? null : substr((string) $c['valido_de'], 0, 10),
                'validoAte' => $c['valido_ate'] === null ? null : substr((string) $c['valido_ate'], 0, 10),
                'limiteUsos' => $c['limite_usos'] === null ? null : (int) $c['limite_usos'],
                'ativo' => (bool) $c['ativo'],
            ],
            $subtotal,
            Util::dataLocal(Util::agora()),
            (int) ($u['usos'] ?? 0),
        );
        return ['id' => $c['id'], 'codigo' => $c['codigo'], 'descricao' => $c['descricao'], 'descontoCentavos' => $desconto];
    }

    /** Pedido + cobrança; emite a cobrança no gateway se ainda não houver (pedido aguardando pagamento). */
    private static function comCobranca(Banco $banco, LojaGateway $gateway, array $config, string $id): array
    {
        $l = self::linhaPedido($banco, $id);
        if ($l === null) {
            throw new ErroIntegridade("pedido {$id} sumiu");
        }
        if (!$l['cobranca_id'] && $l['status'] === 'AGUARDANDO_PAGAMENTO') {
            try {
                $criada = $gateway->criarCobranca([
                    'codigo' => $l['id'],
                    'numero' => (int) $l['numero'],
                    'totalCentavos' => (int) $l['total_centavos'],
                    'pagamento' => $l['pagamento'],
                    'expiraEm' => $l['reserva_ate'],
                    'descricao' => 'Pedido ' . (int) $l['numero'] . ' - CK Frutas',
                    'nomeCliente' => (string) ($l['cliente_nome'] ?? ''),
                ]);
            } catch (\Throwable $e) {
                self::log($config, "falha ao criar a cobrança no gateway {$gateway->nome} (pedido {$id})", $e);
                throw new ErroHttp(503, 'não foi possível gerar o pagamento agora; tente de novo em instantes');
            }
            $banco->executar(
                'UPDATE pedido_online SET cobranca_id = ?, cobranca_dados = ?, atualizado_em = NOW(3) WHERE id = ? AND cobranca_id IS NULL',
                [$criada['id'], json_encode($criada['publica'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $id],
            );
            $l = self::linhaPedido($banco, $id);
        }
        $cobranca = self::cobrancaDe($l);
        if ($cobranca === null) {
            throw new ErroHttp(503, 'pagamento do pedido indisponível no momento');
        }
        return ['pedido' => self::pedidoPublico($l, self::itensDe($banco, [$id])), 'cobranca' => $cobranca];
    }

    /** GET público: emite a cobrança que faltou; se falhar de novo, devolve sem ela. */
    public static function pedidoPublicoComCobranca(Banco $banco, LojaGateway $gateway, array $config, string $codigo): ?array
    {
        $atual = self::buscarPedidoPublico($banco, $codigo);
        if ($atual === null || $atual['cobranca'] !== null || $atual['pedido']['status'] !== 'AGUARDANDO_PAGAMENTO') {
            return $atual;
        }
        try {
            return self::comCobranca($banco, $gateway, $config, $codigo);
        } catch (\Throwable) {
            return $atual;
        }
    }

    // ---------------------------------------------------------------- pagamento

    /**
     * Aviso de pagamento (webhook, ou a simulação): registra em evento_gateway, CONSULTA o gateway e, se PAGO, confirma.
     * $statusForcado: só a simulação (o "pagamento" no simulador) — ver LojaGateway.
     */
    public static function processarAvisoGateway(Banco $banco, LojaGateway $gateway, array $config, ?string $cobrancaId, mixed $payload, ?string $statusForcado = null): string
    {
        // A rota do aviso é pública e sem assinatura: aviso sem cobrança reconhecível, ou de cobrança que não é de
        // nenhum pedido, NÃO grava nada (senão qualquer anônimo enche o banco da hospedagem — achado loja-02).
        if ($cobrancaId === null) {
            return 'IGNORADO';
        }
        if ($banco->uma('SELECT 1 AS x FROM pedido_online WHERE gateway = ? AND cobranca_id = ? LIMIT 1', [$gateway->nome, $cobrancaId]) === null) {
            return 'DESCONHECIDA';
        }
        // Teto por cobrança: o código do pedido é conhecido pelo cliente; sem isso, avisos repetidos de muitos IPs
        // enchem evento_gateway e disparam consultas sem fim à InfinitePay (pentest rodada 3, loja-02-residual).
        if ($statusForcado === null && !(new Limites($banco))->registrar('aviso-cobranca', $cobrancaId, self::MAX_AVISOS_POR_COBRANCA, 600)['permitido']) {
            return 'IGNORADO';
        }
        $eventoId = Util::uuidv7();
        $banco->executar(
            'INSERT INTO evento_gateway (id, gateway, cobranca_id, payload, recebido_em) VALUES (?, ?, ?, ?, NOW(3))',
            [$eventoId, $gateway->nome, $cobrancaId, mb_strcut(Estoque::paraJson($payload), 0, self::MAX_PAYLOAD_AVISO, 'UTF-8')],
        );
        try {
            $status = $statusForcado ?? $gateway->consultarCobranca($cobrancaId, $payload);
            if ($status === 'PAGO') {
                self::confirmarPagamento($banco, $gateway->nome, $cobrancaId);
            }
            $banco->executar('UPDATE evento_gateway SET processado_em = NOW(3), resultado = ? WHERE id = ?', [$status, $eventoId]);
            return $status;
        } catch (\Throwable $e) {
            self::log($config, "falha ao processar aviso do gateway {$gateway->nome} (cobrança {$cobrancaId})", $e);
            try {
                $banco->executar('UPDATE evento_gateway SET erro = ? WHERE id = ?', [mb_substr(get_class($e) . ': ' . $e->getMessage(), 0, 500), $eventoId]);
            } catch (\Throwable) {
                // o erro original é o que importa
            }
            throw new ErroHttp(503, 'não foi possível confirmar o pagamento agora');
        }
    }

    /**
     * Confirmação ÚNICA do pagamento (só depois que o GATEWAY respondeu PAGO, ou a loja confirmou o Pix pela chave).
     * Idempotente. @param array{origem:string, usuarioId?:string} $quem
     */
    public static function confirmarPagamento(Banco $banco, string $gatewayNome, string $cobrancaId, array $quem = ['origem' => 'GATEWAY']): string
    {
        return $banco->transacao(static function (Banco $tx) use ($gatewayNome, $cobrancaId, $quem) {
            $p = $tx->uma('SELECT id, numero, status, pago_em FROM pedido_online WHERE gateway = ? AND cobranca_id = ? FOR UPDATE', [$gatewayNome, $cobrancaId]);
            if ($p === null) {
                return 'DESCONHECIDA';
            }
            $numero = (int) $p['numero'];
            $usuarioId = $quem['origem'] === 'USUARIO' ? $quem['usuarioId'] : null;
            if (D::estoqueBaixado($p['status'])) {
                return 'JA_CONFIRMADO';
            }
            if ($p['status'] === 'CANCELADO') {
                if ($p['pago_em']) {
                    return 'JA_CONFIRMADO';
                }
                $tx->executar('UPDATE pedido_online SET pago_em = NOW(3), estorno_pendente = 1, atualizado_em = NOW(3) WHERE id = ?', [$p['id']]);
                self::registrarEvento($tx, $p['id'], 'CANCELADO', 'CANCELADO', $quem, 'pagamento recebido de pedido já cancelado: devolver ao cliente (estorno manual, Q-015)');
                self::registrarConflitoPedido($tx, $p['id'], 'PAGAMENTO_PEDIDO_CANCELADO', "pedido do site nº {$numero} foi pago depois de cancelado: estornar o pagamento");
                return 'ESTORNO_PENDENTE';
            }
            $expirado = $p['status'] === 'EXPIRADO';
            $itens = self::itensParaEstoque($tx, $p['id']);
            if (!$expirado) {
                self::ajustarReservado($tx, $itens, -1);
            }
            foreach ($itens as $i) {
                $saldo = Estoque::aplicarMovimentacao($tx, [
                    'produtoId' => $i['produto_id'],
                    'tipo' => 'VENDA_ONLINE',
                    'deltaMilesimos' => -(int) $i['quantidade_milesimos'],
                    'motivo' => "pedido do site nº {$numero}",
                    'origemTipo' => self::ORIGEM_PEDIDO,
                    'origemId' => $p['id'],
                    'usuarioId' => $usuarioId,
                ]);
                if ($saldo < 0) {
                    self::registrarConflitoPedido($tx, $p['id'], 'ESTOQUE_NEGATIVO', "{$i['nome_snapshot']}: saldo ficou {$saldo} milésimos (pedido do site nº {$numero})");
                }
            }
            $tx->executar(
                "UPDATE pedido_online SET status = 'PAGO', pago_em = NOW(3), confirmado_por = ?, atualizado_em = NOW(3) WHERE id = ?",
                [$usuarioId, $p['id']],
            );
            $como = $quem['origem'] === 'USUARIO' ? 'pagamento confirmado pela loja (Pix pela chave)' : 'pagamento confirmado no gateway';
            self::registrarEvento($tx, $p['id'], $p['status'], 'PAGO', $quem, $expirado ? "{$como} depois de a reserva expirar (Q-010): conferir o estoque" : $como);
            return 'CONFIRMADO';
        });
    }

    // ---------------------------------------------------------------- painel: mudança de status

    public static function mudarStatus(Banco $banco, string $id, string $novo, ?string $motivo, array $usuario): void
    {
        $banco->transacao(static function (Banco $tx) use ($id, $novo, $motivo, $usuario) {
            self::expirarVencidos($tx);
            // Trava só a linha do pedido (o LEFT JOIN travaria usuário e cupom também no MySQL).
            if ($tx->uma('SELECT id FROM pedido_online WHERE id = ? FOR UPDATE', [$id]) === null) {
                throw new ErroHttp(404, 'pedido não encontrado');
            }
            $p = self::linhaPedido($tx, $id);
            D::validarMudancaStatus($p['status'], $novo, $p['entrega_tipo']);
            $quem = ['origem' => 'USUARIO', 'usuarioId' => $usuario['id']];
            if ($novo !== 'CANCELADO') {
                $tx->executar('UPDATE pedido_online SET status = ?, atualizado_em = NOW(3) WHERE id = ?', [$novo, $id]);
                self::registrarEvento($tx, $id, $p['status'], $novo, $quem, $motivo);
                return;
            }
            if ($motivo === null || $motivo === '') {
                throw new ErroValorInvalido('informe o motivo do cancelamento');
            }
            $itens = self::itensParaEstoque($tx, $id);
            $estornar = false;
            if (D::reservaAtiva($p['status'])) {
                self::ajustarReservado($tx, $itens, -1);
            } elseif (D::estoqueBaixado($p['status'])) {
                $estornar = true;
                foreach ($itens as $i) {
                    Estoque::aplicarMovimentacao($tx, [
                        'produtoId' => $i['produto_id'],
                        'tipo' => 'CANCELAMENTO_VENDA',
                        'deltaMilesimos' => (int) $i['quantidade_milesimos'],
                        'motivo' => $motivo,
                        'origemTipo' => self::ORIGEM_PEDIDO,
                        'origemId' => $id,
                        'usuarioId' => $usuario['id'],
                    ]);
                }
            }
            $tx->executar(
                "UPDATE pedido_online SET status = 'CANCELADO', cancelado_em = NOW(3), cancelado_motivo = ?, cancelado_por = ?,
                        estorno_pendente = (estorno_pendente OR ?), atualizado_em = NOW(3)
                  WHERE id = ?",
                [$motivo, $usuario['id'], $estornar, $id],
            );
            self::registrarEvento($tx, $id, $p['status'], 'CANCELADO', $quem, $estornar ? "{$motivo} — estorno do pagamento pendente (Q-015)" : $motivo);
        });
    }

    /** Pix pela chave: a loja viu o dinheiro no extrato e confirma. Idempotente. */
    public static function confirmarPagamentoManual(Banco $banco, LojaGateway $gateway, string $pedidoId, array $usuario): void
    {
        if (!$gateway->confirmacaoManual()) {
            throw new ErroHttp(409, 'com o banco integrado, o pagamento é confirmado automaticamente pelo banco');
        }
        $p = self::linhaPedido($banco, $pedidoId);
        if ($p === null) {
            throw new ErroHttp(404, 'pedido não encontrado');
        }
        if ($p['gateway'] !== $gateway->nome || !$p['cobranca_id']) {
            throw new ErroHttp(409, 'este pedido não tem Pix pela chave para confirmar');
        }
        self::confirmarPagamento($banco, $gateway->nome, $p['cobranca_id'], ['origem' => 'USUARIO', 'usuarioId' => $usuario['id']]);
    }

    /** Id da cobrança do pedido: false = pedido não existe; null = ainda sem cobrança. */
    public static function cobrancaIdDoPedido(Banco $db, string $codigo): string|null|false
    {
        $l = $db->uma('SELECT cobranca_id FROM pedido_online WHERE id = ?', [$codigo]);
        return $l === null ? false : $l['cobranca_id'];
    }
}
