<?php
declare(strict_types=1);

namespace Frutas\Dominio;

use Frutas\Nucleo\ErroValorInvalido;

/**
 * Regras puras do pedido da loja online (grupo Loja) — cópia em PHP de packages/dominio:
 * pedidoOnline.ts, entrega.ts (taxa), unidades.ts, venda.ts/dinheiro.ts (totalItem), estoque.ts (situacaoNoSite)
 * e cupom.ts (aplicarCupom). A fonte da verdade continua em packages/dominio.
 */
final class LojaPedido
{
    public const STATUS = [
        'AGUARDANDO_PAGAMENTO', 'PAGO', 'SEPARANDO', 'A_CAMINHO', 'PRONTO_RETIRADA', 'ENTREGUE', 'CANCELADO', 'EXPIRADO',
    ];

    public const ROTULO_STATUS = [
        'AGUARDANDO_PAGAMENTO' => 'Aguardando pagamento',
        'PAGO' => 'Pago, a separar',
        'SEPARANDO' => 'Separando',
        'A_CAMINHO' => 'Saiu para entrega',
        'PRONTO_RETIRADA' => 'Pronto para retirar',
        'ENTREGUE' => 'Entregue',
        'CANCELADO' => 'Cancelado',
        'EXPIRADO' => 'Pagamento não feito (expirou)',
    ];

    /** PROVISÓRIO (Q-010 / RN-RES-02). */
    public const PRAZO_RESERVA_MINUTOS = 30;
    /** PROVISÓRIO (Q-040 / D-12). */
    public const DISTANCIA_PADRAO_ENTREGA_KM = 4;
    public const MAXIMO_ITENS_PEDIDO = 60;
    public const MAXIMO_QUANTIDADE_ITEM = 50_000;

    /** unidades.ts (Q-002). */
    public const UNIDADES = [
        'UN' => ['rotulo' => 'unidade', 'fracionavel' => false],
        'KG' => ['rotulo' => 'quilo', 'fracionavel' => true],
        'BANDEJA' => ['rotulo' => 'bandeja', 'fracionavel' => false],
        'CAIXA' => ['rotulo' => 'caixa', 'fracionavel' => false],
        'COPO' => ['rotulo' => 'copo', 'fracionavel' => false],
        'GARRAFA' => ['rotulo' => 'garrafa', 'fracionavel' => false],
        'DUZIA' => ['rotulo' => 'dúzia', 'fracionavel' => false],
    ];

    /** CONFIG_ENTREGA_PADRAO de entrega.ts (valores provisórios, Q-040). */
    private const ENTREGA = ['taxaBase' => 500, 'porKm' => 150, 'taxaMinima' => 800, 'arredondarPara' => 50, 'raioMaximoVarejoKm' => 15];

    public static function ehUnidade(mixed $u): bool
    {
        return is_string($u) && array_key_exists($u, self::UNIDADES);
    }

    public static function fracionavel(string $u): bool
    {
        return self::UNIDADES[$u]['fracionavel'] ?? false;
    }

    public static function ehUuid(mixed $v): bool
    {
        return is_string($v) && (bool) preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $v);
    }

    public static function taxaEntregaProvisoria(string $tipo): int
    {
        if ($tipo === 'RETIRADA') {
            return 0;
        }
        $c = self::ENTREGA;
        $km = self::DISTANCIA_PADRAO_ENTREGA_KM;
        if ($km > $c['raioMaximoVarejoKm']) {
            return 0;
        }
        $bruta = $c['taxaBase'] + (int) round($c['porKm'] * $km);
        $comMinimo = max($bruta, $c['taxaMinima']);
        $passo = max(1, $c['arredondarPara']);
        return (int) (ceil($comMinimo / $passo) * $passo);
    }

    /** @return list<string> */
    public static function proximosStatusDaLoja(string $atual, string $entrega): array
    {
        return match ($atual) {
            'AGUARDANDO_PAGAMENTO' => ['CANCELADO'],
            'PAGO' => ['SEPARANDO', 'CANCELADO'],
            'SEPARANDO' => $entrega === 'ENTREGA' ? ['A_CAMINHO', 'CANCELADO'] : ['PRONTO_RETIRADA', 'CANCELADO'],
            'A_CAMINHO', 'PRONTO_RETIRADA' => ['ENTREGUE'],
            default => [],
        };
    }

    public static function validarMudancaStatus(string $atual, string $novo, string $entrega): void
    {
        if (!in_array($novo, self::proximosStatusDaLoja($atual, $entrega), true)) {
            throw new ErroValorInvalido('não é possível passar o pedido de ' . self::ROTULO_STATUS[$atual] . ' para ' . self::ROTULO_STATUS[$novo]);
        }
    }

    public static function reservaAtiva(string $s): bool
    {
        return $s === 'AGUARDANDO_PAGAMENTO';
    }

    public static function estoqueBaixado(string $s): bool
    {
        return in_array($s, ['PAGO', 'SEPARANDO', 'A_CAMINHO', 'PRONTO_RETIRADA', 'ENTREGUE'], true);
    }

    /** situacaoNoSite de estoque.ts. @return array{disponivel:int, rotulo:string} */
    public static function situacaoNoSite(int $saldo, int $reservado, int $margem, bool $esgotadoManual, bool $vendidoOnline): array
    {
        if (!$vendidoOnline || $esgotadoManual) {
            return ['disponivel' => 0, 'rotulo' => 'ESGOTADO'];
        }
        $d = max(0, $saldo - $reservado - $margem);
        return ['disponivel' => $d, 'rotulo' => $d > 0 ? 'DISPONIVEL' : 'ESGOTADO'];
    }

    /**
     * PROVISÓRIO (Q-047, achado loja-01-residual): quanto UM pedido do site pode reservar de um produto.
     * Metade do disponível; mas estoque pequeno (até 5 kg / 5 unidades) pode ser levado todo, senão a última bandeja
     * nunca sairia pelo site. Assim um pedido anônimo não zera sozinho um produto com estoque de verdade.
     * Quem passa do limite recebe o mesmo 409 "não tem a quantidade pedida" (sem revelar o saldo).
     */
    public const RESERVA_MAXIMA_PERCENTUAL = 50;
    public const RESERVA_LIVRE_MILESIMOS = 5_000;

    public static function reservaMaximaPorPedido(int $disponivel): int
    {
        if ($disponivel <= self::RESERVA_LIVRE_MILESIMOS) {
            return max(0, $disponivel);
        }
        return max(self::RESERVA_LIVRE_MILESIMOS, intdiv($disponivel * self::RESERVA_MAXIMA_PERCENTUAL, 100));
    }

    /**
     * PROVISÓRIO (Q-049, achado loja-01-residual-2): teto GLOBAL das reservas do site num produto. Só o teto por pedido
     * (metade do que SOBROU) deixava 3 endereços esgotarem o catálogo (50% + 25% + 12,5%...). Agora a soma reservada por
     * TODOS os pedidos aguardando pagamento não passa de metade do estoque FÍSICO do produto.
     * Estoque pequeno (até 5 kg / 5 unidades) ainda pode ser levado inteiro por UM pedido, mas só se não houver nenhuma
     * outra reserva aberta nele. Quem passa recebe o mesmo 409 genérico (sem revelar saldo).
     */
    public const RESERVA_GLOBAL_PERCENTUAL = 50;

    public static function cabeNoTetoGlobal(int $saldoFisico, int $reservadoAberto, int $pedido): bool
    {
        if ($pedido <= 0) {
            return true;
        }
        $reservadoAberto = max(0, $reservadoAberto);
        if ($saldoFisico <= self::RESERVA_LIVRE_MILESIMOS && $reservadoAberto === 0) {
            return $pedido <= max(0, $saldoFisico);
        }
        $teto = intdiv(max(0, $saldoFisico), 100) * self::RESERVA_GLOBAL_PERCENTUAL
            + intdiv((max(0, $saldoFisico) % 100) * self::RESERVA_GLOBAL_PERCENTUAL, 100);
        return $pedido <= $teto - $reservadoAberto;
    }

    private static function formatarQuantidade(int $q): string
    {
        $inteiro = intdiv($q, 1000);
        $fracao = str_pad((string) abs($q % 1000), 3, '0', STR_PAD_LEFT);
        return ($q < 0 && $inteiro === 0 ? '-' : '') . $inteiro . ',' . $fracao;
    }

    public static function validarQuantidade(string $unidade, int $q): void
    {
        if ($q <= 0) {
            throw new ErroValorInvalido('a quantidade deve ser maior que zero');
        }
        if (!self::fracionavel($unidade) && $q % 1000 !== 0) {
            throw new ErroValorInvalido('"' . self::UNIDADES[$unidade]['rotulo'] . '" só aceita quantidade inteira (recebido ' . self::formatarQuantidade($q) . ')');
        }
    }

    /** totalItem (venda.ts) = totalLinha: preço × quantidade, metade para cima. */
    public static function totalItem(string $unidade, int $q, int $preco): int
    {
        self::validarQuantidade($unidade, $q);
        if ($preco < 0) {
            throw new ErroValorInvalido('preço unitário deve ser inteiro em centavos e não negativo');
        }
        return intdiv($preco * $q + 500, 1000);
    }

    /** Inteiro "seguro" do JSON (Number.isSafeInteger): int, ou float sem fração. */
    public static function inteiroJs(mixed $v): ?int
    {
        if (is_int($v)) {
            return abs($v) <= 9007199254740991 ? $v : null;
        }
        if (is_float($v) && is_finite($v) && floor($v) === $v && abs($v) <= 9007199254740991) {
            return (int) $v;
        }
        return null;
    }

    private static function trimJs(mixed $v): string
    {
        return is_string($v) ? preg_replace('/^[\s\x{FEFF}\x{A0}]+|[\s\x{FEFF}\x{A0}]+$/u', '', $v) ?? trim($v) : '';
    }

    /** Comprimento como no JS (unidades UTF-16). */
    public static function tamanhoJs(string $s): int
    {
        $u = @mb_convert_encoding($s, 'UTF-16LE', 'UTF-8');
        return is_string($u) ? intdiv(strlen($u), 2) : strlen($s);
    }

    /** String(x) do JS para escalares. */
    private static function textoJs(mixed $v): string
    {
        return match (true) {
            $v === null => 'null',
            is_bool($v) => $v ? 'true' : 'false',
            is_string($v) => $v,
            is_int($v) => (string) $v,
            is_float($v) => floor($v) === $v && abs($v) < 1e21 ? (string) (int) $v : (string) $v,
            is_array($v) => array_is_list($v) ? implode(',', array_map(static fn ($x) => is_array($x) ? '' : self::textoJs($x), $v)) : '[object Object]',
            default => '',
        };
    }

    /**
     * Texto vindo do site (anônimo) sem caracteres de controle nem de direção (U+202A–U+202E, U+2066–U+2069): senão um
     * nome com U+202E aparece invertido no painel de pedidos e no comprovante (achado injecao-06). Não-texto passa igual.
     */
    private static function semControles(mixed $v, bool $manterQuebra = false): mixed
    {
        // Regra única de saneamento (Nucleo/Texto): controle vira espaço; marcas de direção/invisíveis somem.
        return \Frutas\Nucleo\Texto::limparSeTexto($v, $manterQuebra);
    }

    /**
     * validarNovoPedido (corpo do POST /api/loja/pedidos), devolvendo o pedido normalizado:
     * quantidades como int. @return array
     */
    public static function validarNovoPedido(mixed $p): array
    {
        if (!is_array($p)) {
            throw new ErroValorInvalido('pedido inválido');
        }
        $idem = $p['idempotencia'] ?? null;
        // UUID aleatório (o site usa crypto.randomUUID): a chave devolve o pedido já criado, então não pode ser
        // adivinhável (achado loja-04). Antes aceitava qualquer texto de 8 a 64 caracteres.
        if (!self::ehUuid($idem)) {
            throw new ErroValorInvalido('identificador do pedido inválido');
        }
        $idem = strtolower($idem);
        $cliente = is_array($p['cliente'] ?? null) ? $p['cliente'] : [];
        $nome = self::trimJs(self::semControles($cliente['nome'] ?? null));
        if ($nome === '' || self::tamanhoJs($nome) > 120 || !preg_match('/[\p{L}\p{N}]/u', $nome)) {
            throw new ErroValorInvalido('informe o nome');
        }
        $digitos = preg_replace('/\D/', '', array_key_exists('telefone', $cliente) && $cliente['telefone'] !== null ? self::textoJs($cliente['telefone']) : '');
        if (strlen($digitos) < 10 || strlen($digitos) > 11) {
            throw new ErroValorInvalido('informe o WhatsApp com DDD');
        }
        $entrega = is_array($p['entrega'] ?? null) ? $p['entrega'] : [];
        $tipo = $entrega['tipo'] ?? null;
        if ($tipo === 'ENTREGA') {
            $e = self::trimJs($entrega['endereco'] ?? null);
            if ($e === '' || self::tamanhoJs($e) > 300) {
                throw new ErroValorInvalido('informe o endereço de entrega');
            }
        } elseif ($tipo !== 'RETIRADA') {
            throw new ErroValorInvalido('escolha retirada ou entrega');
        }
        $pag = $p['pagamento'] ?? null;
        if ($pag !== 'PIX' && $pag !== 'CARTAO') {
            throw new ErroValorInvalido('escolha Pix ou cartão');
        }
        $obs = $p['observacao'] ?? null;
        if ($obs !== null && (is_string($obs) ? self::tamanhoJs($obs) : (is_array($obs) && array_is_list($obs) ? count($obs) : 0)) > 500) {
            throw new ErroValorInvalido('observação muito longa');
        }
        $cupom = $p['cupom'] ?? null;
        if ($cupom !== null && (!is_string($cupom) || self::tamanhoJs($cupom) > 30)) {
            throw new ErroValorInvalido('cupom inválido');
        }
        $itens = $p['itens'] ?? null;
        if (!is_array($itens) || !array_is_list($itens) || count($itens) === 0) {
            throw new ErroValorInvalido('o carrinho está vazio');
        }
        if (count($itens) > self::MAXIMO_ITENS_PEDIDO) {
            throw new ErroValorInvalido('itens demais no pedido');
        }
        $vistos = [];
        $normal = [];
        foreach ($itens as $i) {
            $pid = is_array($i) ? ($i['produtoId'] ?? null) : null;
            if (!is_string($pid) || $pid === '') {
                throw new ErroValorInvalido('produto inválido');
            }
            // O id é comparado em minúsculas: o mesmo UUID em caixa diferente é o MESMO produto (senão o pedido
            // reservaria o saldo duas vezes — achado injecao-01).
            $pid = strtolower($pid);
            if (isset($vistos[$pid])) {
                throw new ErroValorInvalido('produto repetido no pedido');
            }
            $vistos[$pid] = true;
            $q = self::inteiroJs($i['quantidadeMilesimos'] ?? null);
            if ($q === null || $q <= 0 || $q > self::MAXIMO_QUANTIDADE_ITEM) {
                throw new ErroValorInvalido('quantidade inválida');
            }
            $normal[] = ['produtoId' => $pid, 'quantidadeMilesimos' => $q];
        }
        return [
            'idempotencia' => $idem,
            'cliente' => ['nome' => $nome, 'telefone' => $digitos],
            'entrega' => $tipo === 'ENTREGA' ? ['tipo' => 'ENTREGA', 'endereco' => self::trimJs(self::semControles($entrega['endereco']))] : ['tipo' => 'RETIRADA'],
            'pagamento' => $pag,
            'observacao' => is_string($obs) ? self::trimJs(self::semControles($obs, true)) : null,
            'cupom' => $cupom,
            'itens' => $normal,
        ];
    }

    // ------------------------------------------------------------------ cupom (cupom.ts)

    public static function normalizarCodigoCupom(string $codigo): string
    {
        return (string) preg_replace('/[^A-Z0-9]/', '', mb_strtoupper($codigo, 'UTF-8'));
    }

    /**
     * @param array{ativo:bool,validoDe:?string,validoAte:?string,limiteUsos:?int,pedidoMinimoCentavos:int,tipo:string,valor:int} $c
     */
    public static function aplicarCupom(array $c, int $subtotal, string $hoje, int $usos): int
    {
        if (!$c['ativo']) {
            throw new ErroValorInvalido('este cupom não vale mais');
        }
        if ($c['validoDe'] && $hoje < $c['validoDe']) {
            throw new ErroValorInvalido('este cupom ainda não começou a valer');
        }
        if ($c['validoAte'] && $hoje > $c['validoAte']) {
            throw new ErroValorInvalido('este cupom venceu');
        }
        if ($c['limiteUsos'] !== null && $usos >= $c['limiteUsos']) {
            throw new ErroValorInvalido('este cupom já esgotou');
        }
        if ($subtotal < $c['pedidoMinimoCentavos']) {
            $reais = number_format($c['pedidoMinimoCentavos'] / 100, 2, ',', '');
            throw new ErroValorInvalido("este cupom pede um pedido mínimo de R$ {$reais}");
        }
        $desconto = $c['tipo'] === 'PERCENTUAL' ? intdiv($subtotal * $c['valor'], 100) : $c['valor'];
        return max(0, min($desconto, $subtotal));
    }
}
