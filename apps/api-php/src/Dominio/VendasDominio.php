<?php
declare(strict_types=1);

namespace Frutas\Dominio;

use Frutas\Nucleo\ErroValorInvalido;

/**
 * Regras puras da venda do balcão e da devolução parcial — cópia em PHP de packages/dominio/src/{venda,devolucao,
 * unidades,dinheiro,codigos}.ts (só o que as rotas de vendas usam). A fonte da verdade continua lá.
 */
final class VendasDominio
{
    public const MAX_SEGURO = 9007199254740991; // Number.MAX_SAFE_INTEGER

    // PROVISÓRIO: Q-018 — formas aceitas no balcão ainda não confirmadas (doc 16 §16.5).
    public const FORMAS_PAGAMENTO = ['DINHEIRO', 'PIX', 'CARTAO_DEBITO', 'CARTAO_CREDITO', 'FIADO'];

    /** PROVISÓRIO: Q-018 — maquininhas/contas (doc 15, pergunta 6). */
    public const CONTAS_RECEBIMENTO = [
        'ITAU_REDE' => 'Itaú (maquininha Rede)',
        'BRADESCO_CIELO' => 'Bradesco (maquininha Cielo)',
        'INFINITEPAY' => 'InfinitePay',
        'C6' => 'C6 Bank',
        'OUTRA' => 'Outra',
    ];

    private const FORMAS_QUE_EXIGEM_CONTA = ['CARTAO_DEBITO', 'CARTAO_CREDITO'];
    private const FORMAS_SEM_CONTA = ['DINHEIRO', 'FIADO'];

    /** PROVISÓRIO: Q-012 — fiado no balcão aceito, sempre com cliente identificado. */
    public const FIADO_NO_BALCAO_PERMITIDO = true;

    /** Unidades (doc 15, pergunta 2; lista final pendente Q-002). */
    public const UNIDADES = [
        'UN' => ['rotulo' => 'unidade', 'abreviacao' => 'un', 'fracionavel' => false],
        'KG' => ['rotulo' => 'quilo', 'abreviacao' => 'kg', 'fracionavel' => true],
        'BANDEJA' => ['rotulo' => 'bandeja', 'abreviacao' => 'bdj', 'fracionavel' => false],
        'CAIXA' => ['rotulo' => 'caixa', 'abreviacao' => 'cx', 'fracionavel' => false],
        'COPO' => ['rotulo' => 'copo', 'abreviacao' => 'copo', 'fracionavel' => false],
        'GARRAFA' => ['rotulo' => 'garrafa', 'abreviacao' => 'gf', 'fracionavel' => false],
        'DUZIA' => ['rotulo' => 'dúzia', 'abreviacao' => 'dz', 'fracionavel' => false],
    ];

    public static function ehUnidade(string $v): bool
    {
        return array_key_exists($v, self::UNIDADES);
    }

    public static function ehFormaPagamento(string $v): bool
    {
        return in_array($v, self::FORMAS_PAGAMENTO, true);
    }

    public static function ehContaRecebimento(string $v): bool
    {
        return array_key_exists($v, self::CONTAS_RECEBIMENTO);
    }

    private static function ehSeguro(mixed $v): bool
    {
        return is_int($v) && $v >= -self::MAX_SEGURO && $v <= self::MAX_SEGURO;
    }

    // ------------------------------------------------------------------ dinheiro / quantidade

    public static function formatarQuantidade(int $q, int $casas = 3): string
    {
        $inteiro = intdiv($q, 1000);
        if ($casas === 0) {
            return (string) $inteiro;
        }
        $fracao = str_pad((string) abs($q % 1000), 3, '0', STR_PAD_LEFT);
        return ($q < 0 && $inteiro === 0 ? '-' : '') . $inteiro . ',' . $fracao;
    }

    public static function descreverQuantidade(string $unidade, int $q): string
    {
        $u = self::UNIDADES[$unidade];
        return $u['fracionavel'] ? self::formatarQuantidade($q) . ' ' . $u['abreviacao'] : self::formatarQuantidade($q, 0) . ' ' . $u['abreviacao'];
    }

    /** preço × milésimos, metade para cima ao centavo (PROVISÓRIO: Q-002 / RN-VEN-05). */
    public static function totalLinha(int $preco, int $q): int
    {
        if ($preco < 0 || $q < 0) {
            throw new ErroValorInvalido('preço e quantidade não podem ser negativos');
        }
        if ((float) $preco * (float) $q + 500 > self::MAX_SEGURO) {
            throw new ErroValorInvalido('preço × quantidade grande demais para calcular com exatidão');
        }
        return intdiv($preco * $q + 500, 1000);
    }

    public static function validarQuantidade(string $unidade, mixed $q): void
    {
        if (!self::ehSeguro($q) || $q <= 0) {
            throw new ErroValorInvalido('a quantidade deve ser maior que zero');
        }
        $u = self::UNIDADES[$unidade];
        if (!$u['fracionavel'] && $q % 1000 !== 0) {
            throw new ErroValorInvalido("\"{$u['rotulo']}\" só aceita quantidade inteira (recebido " . self::formatarQuantidade($q) . ')');
        }
    }

    private static function exigirCentavos(mixed $v, string $nome, int $minimo = 0): void
    {
        if (!self::ehSeguro($v) || $v < $minimo) {
            throw new ErroValorInvalido("{$nome} deve ser inteiro em centavos" . ($minimo > 0 ? ' e maior que zero' : ' e não negativo'));
        }
    }

    /** @param array{unidade:string, quantidadeMilesimos:int, precoUnitarioCentavos:int} $item */
    public static function totalItem(array $item): int
    {
        self::validarQuantidade($item['unidade'], $item['quantidadeMilesimos']);
        self::exigirCentavos($item['precoUnitarioCentavos'], 'preço unitário');
        return self::totalLinha($item['precoUnitarioCentavos'], $item['quantidadeMilesimos']);
    }

    /**
     * Soma dos pagamentos = total (exato). Troco só em dinheiro.
     * @param list<array{forma:string, valorCentavos:int, recebidoCentavos?:?int, contaRecebimento?:?string}> $pagamentos
     * @return array{trocoCentavos:int, fiadoCentavos:int}
     */
    public static function validarPagamentos(int $total, array $pagamentos): array
    {
        self::exigirCentavos($total, 'total');
        $soma = 0;
        $troco = 0;
        $fiado = 0;
        foreach ($pagamentos as $p) {
            $forma = (string) $p['forma'];
            if (!self::ehFormaPagamento($forma)) {
                throw new ErroValorInvalido("forma de pagamento inválida: {$forma}");
            }
            self::exigirCentavos($p['valorCentavos'], "valor do pagamento ({$forma})", 1);
            $soma += $p['valorCentavos'];
            if ($forma === 'FIADO') {
                $fiado += $p['valorCentavos'];
            }
            $recebido = $p['recebidoCentavos'] ?? null;
            if ($recebido !== null) {
                if ($forma !== 'DINHEIRO') {
                    throw new ErroValorInvalido('troco só existe em pagamento em dinheiro');
                }
                self::exigirCentavos($recebido, 'valor recebido em dinheiro');
                if ($recebido < $p['valorCentavos']) {
                    throw new ErroValorInvalido('valor recebido em dinheiro é menor que o valor pago');
                }
                $troco += $recebido - $p['valorCentavos'];
            }
            $conta = $p['contaRecebimento'] ?? null;
            if ($conta !== null && !self::ehContaRecebimento((string) $conta)) {
                throw new ErroValorInvalido("maquininha/conta desconhecida: {$conta}");
            }
            if ($conta === null && in_array($forma, self::FORMAS_QUE_EXIGEM_CONTA, true)) {
                throw new ErroValorInvalido('informe em qual maquininha/conta o cartão foi passado');
            }
            if ($conta !== null && in_array($forma, self::FORMAS_SEM_CONTA, true)) {
                throw new ErroValorInvalido("pagamento em {$forma} não tem maquininha/conta");
            }
        }
        if ($soma !== $total) {
            throw new ErroValorInvalido("a soma dos pagamentos ({$soma}) é diferente do total da venda ({$total})");
        }
        return ['trocoCentavos' => $troco, 'fiadoCentavos' => $fiado];
    }

    /**
     * @param list<array{unidade:string, quantidadeMilesimos:int, precoUnitarioCentavos:int}> $itens
     * @return array{subtotaisItens:list<int>, subtotalCentavos:int, descontoCentavos:int, totalCentavos:int, trocoCentavos:int, fiadoCentavos:int}
     */
    public static function calcularVenda(array $itens, int $desconto, array $pagamentos, ?string $clienteId, bool $podeDarDesconto): array
    {
        if (!$itens) {
            throw new ErroValorInvalido('a venda precisa ter pelo menos um item');
        }
        $subtotais = array_map([self::class, 'totalItem'], $itens);
        $subtotal = array_sum($subtotais);
        self::exigirCentavos($desconto, 'desconto');
        if ($desconto > 0 && !$podeDarDesconto) {
            throw new ErroValorInvalido('seu perfil não pode dar desconto');
        }
        if ($desconto > $subtotal) {
            throw new ErroValorInvalido('o desconto não pode ser maior que o subtotal');
        }
        $total = $subtotal - $desconto;
        $pg = self::validarPagamentos($total, $pagamentos);
        if ($pg['fiadoCentavos'] > 0) {
            if (!self::FIADO_NO_BALCAO_PERMITIDO) {
                throw new ErroValorInvalido('fiado não é aceito no balcão');
            }
            if (!$clienteId) {
                throw new ErroValorInvalido('venda fiada precisa de cliente identificado');
            }
        }
        return [
            'subtotaisItens' => $subtotais,
            'subtotalCentavos' => $subtotal,
            'descontoCentavos' => $desconto,
            'totalCentavos' => $total,
            'trocoCentavos' => $pg['trocoCentavos'],
            'fiadoCentavos' => $pg['fiadoCentavos'],
        ];
    }

    // ------------------------------------------------------------------ códigos do livrinho

    public static function digitoVerificadorEan(string $semDigito): int
    {
        if (!preg_match('/^\d+$/', $semDigito) || (strlen($semDigito) !== 12 && strlen($semDigito) !== 7)) {
            throw new ErroValorInvalido('EAN sem dígito deve ter 7 ou 12 dígitos');
        }
        $soma = 0;
        $n = strlen($semDigito);
        for ($i = 0; $i < $n; $i++) {
            $soma += (int) $semDigito[$n - 1 - $i] * ($i % 2 === 0 ? 3 : 1);
        }
        return (10 - ($soma % 10)) % 10;
    }

    public static function eanDoLivrinho(int $codigoCurto): string
    {
        if ($codigoCurto < 1 || $codigoCurto > 99999) {
            throw new ErroValorInvalido('código curto deve estar entre 1 e 99999');
        }
        $base = '29' . str_pad((string) $codigoCurto, 5, '0', STR_PAD_LEFT) . '00000';
        return $base . self::digitoVerificadorEan($base);
    }

    // ------------------------------------------------------------------ devolução parcial (Q-015, PROVISÓRIO)

    /** round(a × b / c) com inteiros, metade para cima (a, b ≥ 0; c > 0). */
    private static function proporcao(int $a, int $b, int $c): int
    {
        return intdiv(2 * $a * $b + $c, 2 * $c);
    }

    private static function brutoAcumulado(array $i, int $q): int
    {
        if ($q >= $i['quantidadeMilesimos']) {
            return $i['subtotalCentavos'];
        }
        return self::proporcao($i['subtotalCentavos'], $q, $i['quantidadeMilesimos']);
    }

    private static function liquidoAcumulado(int $subtotalVenda, int $totalVenda, int $bruto): int
    {
        if ($subtotalVenda <= 0) {
            return 0;
        }
        if ($bruto >= $subtotalVenda) {
            return $totalVenda;
        }
        return self::proporcao($bruto, $totalVenda, $subtotalVenda);
    }

    /**
     * @param list<array{itemId:string,nome:string,unidade:string,quantidadeMilesimos:int,subtotalCentavos:int,devolvidoMilesimos:int}> $itens
     * @param list<array{pagamentoId:string,forma:string,valorCentavos:int,devolvidoCentavos:int}> $pagamentos
     * @param list<array{itemId:string,quantidadeMilesimos:int}> $pedido
     * @return array{valorCentavos:int, itens:list<array{itemId:string,quantidadeMilesimos:int,valorBrutoCentavos:int}>, pagamentos:list<array{pagamentoId:string,forma:string,valorCentavos:int}>}
     */
    public static function calcularDevolucao(int $subtotalVenda, int $totalVenda, array $itens, array $pagamentos, array $pedido): array
    {
        if (!$pedido) {
            throw new ErroValorInvalido('escolha pelo menos um item para devolver');
        }
        $porId = [];
        foreach ($itens as $i) {
            $porId[$i['itemId']] = $i;
        }
        $pedidoPorItem = [];
        $ordemPedido = [];
        foreach ($pedido as $k => $p) {
            $item = $porId[$p['itemId']] ?? null;
            if ($item === null) {
                throw new ErroValorInvalido('item não é desta venda');
            }
            if (array_key_exists($p['itemId'], $pedidoPorItem)) {
                throw new ErroValorInvalido("{$item['nome']}: item repetido na devolução");
            }
            $q = $p['quantidadeMilesimos'];
            if (!self::ehSeguro($q) || $q <= 0) {
                throw new ErroValorInvalido("{$item['nome']}: a quantidade devolvida deve ser maior que zero");
            }
            $u = self::UNIDADES[$item['unidade']] ?? null;
            if ($u !== null && !$u['fracionavel'] && $q % 1000 !== 0) {
                throw new ErroValorInvalido("{$item['nome']}: \"{$u['rotulo']}\" só aceita quantidade inteira");
            }
            $resta = $item['quantidadeMilesimos'] - $item['devolvidoMilesimos'];
            if ($resta <= 0) {
                throw new ErroValorInvalido("{$item['nome']}: já foi todo devolvido");
            }
            if ($q > $resta) {
                $texto = $u !== null ? self::descreverQuantidade($item['unidade'], $resta) : (string) $resta;
                throw new ErroValorInvalido("{$item['nome']}: só dá para devolver {$texto} (o resto já foi devolvido ou não foi vendido)");
            }
            $pedidoPorItem[$p['itemId']] = $q;
            $ordemPedido[$p['itemId']] = $k;
        }

        $brutoAntes = 0;
        $brutoDepois = 0;
        $saida = [];
        foreach ($itens as $i) {
            $antes = self::brutoAcumulado($i, $i['devolvidoMilesimos']);
            $q = $pedidoPorItem[$i['itemId']] ?? 0;
            $depois = self::brutoAcumulado($i, $i['devolvidoMilesimos'] + $q);
            $brutoAntes += $antes;
            $brutoDepois += $depois;
            if ($q > 0) {
                $saida[] = ['itemId' => $i['itemId'], 'quantidadeMilesimos' => $q, 'valorBrutoCentavos' => $depois - $antes];
            }
        }
        usort($saida, static fn ($a, $b) => $ordemPedido[$a['itemId']] <=> $ordemPedido[$b['itemId']]);

        $valor = self::liquidoAcumulado($subtotalVenda, $totalVenda, $brutoDepois) - self::liquidoAcumulado($subtotalVenda, $totalVenda, $brutoAntes);
        return ['valorCentavos' => $valor, 'itens' => $saida, 'pagamentos' => self::ratearPagamentos($pagamentos, $valor)];
    }

    private static function ratearPagamentos(array $pagamentos, int $valor): array
    {
        $restantes = array_map(static fn ($p) => max(0, $p['valorCentavos'] - $p['devolvidoCentavos']), $pagamentos);
        $totalRestante = array_sum($restantes);
        if ($valor <= 0) {
            return [];
        }
        if ($valor > $totalRestante) {
            throw new ErroValorInvalido('o valor a devolver passa do que ainda falta devolver nos pagamentos desta venda');
        }
        $partes = array_map(static fn ($r) => intdiv($valor * $r, $totalRestante), $restantes);
        $sobra = $valor - array_sum($partes);
        for ($k = 0; $sobra > 0 && $k < count($partes); $k++) {
            $cabe = min($sobra, $restantes[$k] - $partes[$k]);
            $partes[$k] += $cabe;
            $sobra -= $cabe;
        }
        $r = [];
        foreach ($pagamentos as $k => $p) {
            if ($partes[$k] > 0) {
                $r[] = ['pagamentoId' => $p['pagamentoId'], 'forma' => $p['forma'], 'valorCentavos' => $partes[$k]];
            }
        }
        return $r;
    }
}
