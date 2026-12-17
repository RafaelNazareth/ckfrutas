<?php
declare(strict_types=1);

namespace Frutas\Dominio;

use Frutas\Nucleo\ErroValorInvalido;

/**
 * Movimentos de caixa do PDV (cópia de packages/dominio/src/movimentosCaixa.ts; a fonte continua lá). Doc 24.
 * PROVISÓRIO (doc 19 item 4): abrir não é obrigatório para vender; diferença no fechamento só fica registrada.
 */
final class CaixaGaveta
{
    public const TIPOS = ['SANGRIA', 'SUPRIMENTO'];
    public const MAX_MOTIVO = 120;
    public const FORMAS_PAGAMENTO = ['DINHEIRO', 'PIX', 'CARTAO_DEBITO', 'CARTAO_CREDITO', 'FIADO'];

    private static function exigirCentavos(mixed $valor, string $nome, int $minimo = 0): void
    {
        if (!is_int($valor) || abs($valor) > 9007199254740991) {
            throw new ErroValorInvalido("{$nome} deve ser inteiro em centavos (recebido: " . (string) $valor . ')');
        }
        if ($valor < $minimo) {
            throw new ErroValorInvalido($minimo > 0 ? "{$nome} precisa ser maior que zero" : "{$nome} não pode ser negativo");
        }
    }

    public static function validarFundoTroco(int $fundo): int
    {
        self::exigirCentavos($fundo, 'fundo de troco');
        return $fundo;
    }

    /** @return array{tipo:string,valorCentavos:int,motivo:?string} */
    public static function validarMovimento(string $tipo, int $valor, ?string $motivo): array
    {
        if (!in_array($tipo, self::TIPOS, true)) {
            throw new ErroValorInvalido("tipo de movimento inválido: {$tipo}");
        }
        self::exigirCentavos($valor, $tipo === 'SANGRIA' ? 'valor da sangria' : 'valor do suprimento', 1);
        $m = $motivo === null ? '' : self::aparar($motivo);
        $m = $m === '' ? null : $m;
        if ($m !== null && self::tamanhoJs($m) > self::MAX_MOTIVO) {
            throw new ErroValorInvalido('motivo muito longo (máximo ' . self::MAX_MOTIVO . ' letras)');
        }
        return ['tipo' => $tipo, 'valorCentavos' => $valor, 'motivo' => $m];
    }

    /** @param list<array{tipo:string,valorCentavos:int}> $movimentos */
    public static function calcularGaveta(int $fundo, int $vendasDinheiro, int $devolucoes, array $movimentos): array
    {
        self::exigirCentavos($fundo, 'fundo de troco');
        self::exigirCentavos($vendasDinheiro, 'dinheiro das vendas');
        self::exigirCentavos($devolucoes, 'devoluções em dinheiro');
        $sup = 0;
        $sang = 0;
        foreach ($movimentos as $m) {
            $v = self::validarMovimento($m['tipo'], $m['valorCentavos'], null);
            if ($v['tipo'] === 'SUPRIMENTO') {
                $sup += $v['valorCentavos'];
            } else {
                $sang += $v['valorCentavos'];
            }
        }
        return [
            'fundoCentavos' => $fundo,
            'vendasDinheiroCentavos' => $vendasDinheiro,
            'recebimentosFiadoDinheiroCentavos' => 0,
            'suprimentosCentavos' => $sup,
            'sangriasCentavos' => $sang,
            'devolucoesDinheiroCentavos' => $devolucoes,
            'esperadoCentavos' => $fundo + $vendasDinheiro + $sup - $sang - $devolucoes,
        ];
    }

    /**
     * Gaveta montada na LEITURA (GET /api/caixa/sessao e fechamento) a partir do que já está gravado: não revalida
     * (o que entrou já passou por validarFundoTroco/validarMovimento) e satura as somas em ±2^53−1. Antes um valor
     * gigante gravado por importação/versão antiga deixava a sessão com 400 para sempre (achado injecao-02-extrato).
     * @param list<array{tipo:string,valorCentavos:int|float}> $movimentos
     */
    public static function calcularGavetaGravada(mixed $fundo, mixed $vendasDinheiro, mixed $devolucoes, array $movimentos): array
    {
        $fundo = RelatoriosDominio::limitar($fundo);
        $vendasDinheiro = RelatoriosDominio::limitar($vendasDinheiro);
        $devolucoes = RelatoriosDominio::limitar($devolucoes);
        $sup = 0;
        $sang = 0;
        foreach ($movimentos as $m) {
            if ($m['tipo'] === 'SUPRIMENTO') {
                $sup = RelatoriosDominio::somar($sup, $m['valorCentavos']);
            } else {
                $sang = RelatoriosDominio::somar($sang, $m['valorCentavos']);
            }
        }
        return [
            'fundoCentavos' => $fundo,
            'vendasDinheiroCentavos' => $vendasDinheiro,
            'recebimentosFiadoDinheiroCentavos' => 0,
            'suprimentosCentavos' => $sup,
            'sangriasCentavos' => $sang,
            'devolucoesDinheiroCentavos' => $devolucoes,
            'esperadoCentavos' => RelatoriosDominio::somar($fundo, $vendasDinheiro, $sup, -$sang, -$devolucoes),
        ];
    }

    /** Diferença na leitura do que já foi gravado (sem revalidar; saturada). */
    public static function diferencaGravada(mixed $contado, mixed $esperado): array
    {
        $d = RelatoriosDominio::somar($contado, -RelatoriosDominio::limitar($esperado));
        return ['diferencaCentavos' => $d, 'situacao' => $d === 0 ? 'CONFERE' : ($d > 0 ? 'SOBRA' : 'FALTA')];
    }

    /** contado − esperado (positivo = sobra). PROVISÓRIO: não bloqueia. */
    public static function diferenca(int $contado, int $esperado): array
    {
        self::exigirCentavos($contado, 'dinheiro contado');
        $d = $contado - $esperado;
        return ['diferencaCentavos' => $d, 'situacao' => $d === 0 ? 'CONFERE' : ($d > 0 ? 'SOBRA' : 'FALTA')];
    }

    /** PROVISÓRIO (doc 19 item 4): a sangria não pode tirar mais do que o dinheiro esperado na gaveta. */
    public static function conferirSangria(int $valor, int $esperado): void
    {
        if ($valor > $esperado) {
            $reais = static fn (int $c) => number_format($c / 100, 2, ',', '');
            throw new ErroValorInvalido(
                'a sangria (R$ ' . $reais($valor) . ') é maior que o dinheiro esperado na gaveta (R$ ' . $reais(max($esperado, 0)) . '); confira o valor',
            );
        }
    }

    /** trim() do JS (espaços Unicode). */
    private static function aparar(string $s): string
    {
        return preg_replace('/^[\s\x{FEFF}\x{A0}]+|[\s\x{FEFF}\x{A0}]+$/u', '', $s) ?? trim($s);
    }

    /** .length do JS (unidades UTF-16). */
    private static function tamanhoJs(string $s): int
    {
        return intdiv(strlen((string) mb_convert_encoding($s, 'UTF-16LE', 'UTF-8')), 2);
    }
}
