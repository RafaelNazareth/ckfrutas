<?php
declare(strict_types=1);

namespace Frutas\Dominio;

use Frutas\Nucleo\ErroValorInvalido;
use Frutas\Nucleo\Util;

/** Cópia em PHP de packages/dominio/src/despesas.ts (a fonte continua lá). PROVISÓRIO (Q-032). */
final class DespesasDominio
{
    public const CATEGORIAS = ['Aluguel', 'Funcionários', 'Combustível', 'Embalagens', 'Fornecedor', 'Outras'];
    public const FORMAS_PAGAMENTO = ['DINHEIRO', 'PIX', 'CARTAO_DEBITO', 'CARTAO_CREDITO', 'TRANSFERENCIA', 'BOLETO', 'OUTRA'];
    public const MAXIMO_CATEGORIA = 60;

    public static function normalizarCategoria(string $texto): string
    {
        $limpo = preg_replace('/\s+/u', ' ', preg_replace('/^\s+|\s+$/u', '', $texto) ?? '') ?? '';
        if ($limpo === '') {
            throw new ErroValorInvalido('informe a categoria');
        }
        if (mb_strlen($limpo, 'UTF-8') > self::MAXIMO_CATEGORIA) {
            throw new ErroValorInvalido('a categoria pode ter no máximo ' . self::MAXIMO_CATEGORIA . ' letras');
        }
        $chave = RelatoriosDominio::semAcento($limpo);
        foreach (self::CATEGORIAS as $c) {
            if (RelatoriosDominio::semAcento($c) === $chave) {
                return $c;
            }
        }
        return mb_strtoupper(mb_substr($limpo, 0, 1, 'UTF-8'), 'UTF-8') . mb_substr($limpo, 1, null, 'UTF-8');
    }

    public static function validarDataDespesa(string $data, string $hoje): void
    {
        Util::somarDias($data, 0);
        if ($data > $hoje) {
            throw new ErroValorInvalido('a data da despesa não pode ser no futuro');
        }
    }

    public static function montarResultado(int $vendasBrutas, int $devolucoes, int $custoMercadorias, int $despesas): array
    {
        // Limitados (RelatoriosDominio::limitar): valores gigantes no banco saturam em vez de estourar (injecao-02-bypass).
        $liquidas = RelatoriosDominio::limitar($vendasBrutas - $devolucoes);
        $lucroBruto = RelatoriosDominio::limitar($liquidas - $custoMercadorias);
        $resultado = RelatoriosDominio::limitar($lucroBruto - $despesas);
        return [
            'vendasBrutasCentavos' => $vendasBrutas,
            'devolucoesCentavos' => $devolucoes,
            'custoMercadoriasCentavos' => $custoMercadorias,
            'despesasCentavos' => $despesas,
            'vendasLiquidasCentavos' => $liquidas,
            'lucroBrutoCentavos' => $lucroBruto,
            'resultadoCentavos' => $resultado,
            'margemResultado' => $liquidas > 0 ? $resultado / $liquidas : null,
        ];
    }

    /** @param list<array{categoria:string,valorCentavos:int}> $porCategoria */
    public static function csvResultado(array $r, array $p, array $porCategoria): string
    {
        $D = RelatoriosDominio::class;
        $n = static fn (int $c) => $D::n($D::centavosParaCsv($c));
        $titulo = $p['de'] === $p['ate'] ? $D::formatarDataBR($p['de']) : $D::formatarDataBR($p['de']) . ' a ' . $D::formatarDataBR($p['ate']);
        $linhas = [
            ["Resultado de {$titulo}", 'Valor (R$)'],
            ['Vendas', $n($r['vendasBrutasCentavos'])],
            ['(−) Devoluções e cancelamentos', $n(-$r['devolucoesCentavos'])],
            ['Vendas líquidas', $n($r['vendasLiquidasCentavos'])],
            ['(−) Custo das mercadorias', $n(-$r['custoMercadoriasCentavos'])],
            ['Lucro bruto', $n($r['lucroBrutoCentavos'])],
            ['(−) Despesas', $n(-$r['despesasCentavos'])],
            ['Resultado', $n($r['resultadoCentavos'])],
            ['Margem do resultado (%)', $r['margemResultado'] === null ? '' : $D::n($D::percentualParaCsv($r['margemResultado']))],
            [],
            ['Despesas por categoria', 'Valor (R$)'],
        ];
        foreach ($porCategoria as $d) {
            $linhas[] = [$d['categoria'], $n($d['valorCentavos'])];
        }
        return $D::gerarCsv($linhas);
    }
}
