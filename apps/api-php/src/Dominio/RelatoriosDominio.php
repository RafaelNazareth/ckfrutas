<?php
declare(strict_types=1);

namespace Frutas\Dominio;

use Frutas\Nucleo\ErroValorInvalido;
use Frutas\Nucleo\Util;

/**
 * Cópia em PHP de packages/dominio/src/relatorios.ts e margem.ts (a fonte continua lá).
 * Dinheiro em centavos, quantidade em milésimos. PROVISÓRIO (Q-024, Q-025, Q-032): ver o TS.
 */
final class RelatoriosDominio
{
    public const CANAIS = ['BALCAO', 'ATACADO', 'SITE'];
    public const ORDENS_PRODUTOS = ['valor', 'quantidade', 'nome'];
    public const MAXIMO_DIAS = 400;
    public const FORMAS_PAGAMENTO = ['DINHEIRO', 'PIX', 'CARTAO_DEBITO', 'CARTAO_CREDITO', 'FIADO'];

    /** Unidades (dominio/unidades.ts), na ordem do cadastro. */
    public const UNIDADES = [
        'UN' => ['abreviacao' => 'un', 'fracionavel' => false],
        'KG' => ['abreviacao' => 'kg', 'fracionavel' => true],
        'BANDEJA' => ['abreviacao' => 'bdj', 'fracionavel' => false],
        'CAIXA' => ['abreviacao' => 'cx', 'fracionavel' => false],
        'COPO' => ['abreviacao' => 'copo', 'fracionavel' => false],
        'GARRAFA' => ['abreviacao' => 'gf', 'fracionavel' => false],
        'DUZIA' => ['abreviacao' => 'dz', 'fracionavel' => false],
    ];

    /** Maior inteiro exato no JavaScript (Number.MAX_SAFE_INTEGER): o teto de qualquer valor que sai num relatório. */
    public const MAX_SEGURO = 9007199254740991;

    /**
     * Valor vindo do banco (int, float de soma grande, texto de DECIMAL) como inteiro limitado a ±MAX_SEGURO.
     * Robustez dos relatórios (achado injecao-02-bypass): nenhum dado gravado — mesmo absurdo, de importação ou de
     * versão antiga — pode deixar um relatório em erro 500 para sempre. O valor satura no teto em vez de estourar
     * (int de 64 bits virando float → TypeError, ou BIGINT out of range no SQL).
     */
    public static function limitar(mixed $v): int
    {
        if (is_int($v)) {
            return max(-self::MAX_SEGURO, min(self::MAX_SEGURO, $v));
        }
        if (is_string($v) && preg_match('/^-?\d{1,18}$/', $v)) {
            return self::limitar((int) $v);
        }
        $f = is_float($v) ? $v : (is_numeric($v) ? (float) $v : 0.0);
        if (is_nan($f)) {
            return 0;
        }
        if ($f >= self::MAX_SEGURO) {
            return self::MAX_SEGURO;
        }
        if ($f <= -self::MAX_SEGURO) {
            return -self::MAX_SEGURO;
        }
        return (int) round($f);
    }

    /** Soma saturada em ±MAX_SEGURO (cada parcela é limitada antes: a soma de duas nunca estoura o int de 64 bits). */
    public static function somar(mixed ...$valores): int
    {
        $t = 0;
        foreach ($valores as $v) {
            $t = self::limitar($t + self::limitar($v));
        }
        return $t;
    }

    /** Texto de DECIMAL do banco (ex.: SUM grande) como int exato se couber, senão float (aproximado). */
    public static function numeroDoBanco(mixed $v): int|float
    {
        if (is_int($v) || is_float($v)) {
            return $v;
        }
        $s = trim((string) $v);
        if (preg_match('/^-?\d{1,18}$/', $s)) {
            return (int) $s;
        }
        return is_numeric($s) ? (float) $s : 0;
    }

    /** Divisão inteira arredondando para baixo (Math.floor(a / b) do JS, sem perder precisão). */
    public static function divPiso(int $a, int $b): int
    {
        $q = intdiv($a, $b);
        if ($a % $b !== 0 && (($a < 0) !== ($b < 0))) {
            $q--;
        }
        return $q;
    }

    /** @return array{de:string,ate:string} */
    public static function periodoPadrao(string $hoje): array
    {
        return ['de' => substr($hoje, 0, 8) . '01', 'ate' => $hoje];
    }

    private static function diferencaDias(string $de, string $ate): int
    {
        Util::somarDias($de, 0);
        Util::somarDias($ate, 0);
        $a = new \DateTimeImmutable($de . 'T12:00:00Z');
        $b = new \DateTimeImmutable($ate . 'T12:00:00Z');
        return (int) round(($b->getTimestamp() - $a->getTimestamp()) / 86400);
    }

    /** @param array{de:string,ate:string} $p */
    public static function validarPeriodo(array $p): int
    {
        $dias = self::diferencaDias($p['de'], $p['ate']) + 1;
        if ($dias < 1) {
            throw new ErroValorInvalido('a data inicial deve ser igual ou anterior à data final');
        }
        if ($dias > self::MAXIMO_DIAS) {
            throw new ErroValorInvalido('o período pode ter no máximo ' . self::MAXIMO_DIAS . " dias (pedido: {$dias})");
        }
        return $dias;
    }

    /** @return list<string> */
    public static function diasDoPeriodo(array $p): array
    {
        $n = self::validarPeriodo($p);
        $r = [];
        for ($i = 0; $i < $n; $i++) {
            $r[] = Util::somarDias($p['de'], $i);
        }
        return $r;
    }

    public static function ticketMedio(int $total, int $quantidade): int
    {
        if ($quantidade <= 0) {
            return 0;
        }
        return self::divPiso(2 * $total + $quantidade, 2 * $quantidade);
    }

    /** @param array<string, array{totalCentavos:int,quantidade:int}> $totais */
    public static function montarResumo(array $totais): array
    {
        $geralTotal = 0;
        $geralQtd = 0;
        foreach (self::CANAIS as $c) {
            $geralTotal = self::somar($geralTotal, $totais[$c]['totalCentavos'] ?? 0);
            $geralQtd = self::somar($geralQtd, $totais[$c]['quantidade'] ?? 0);
        }
        $resumo = static fn (int $t, int $q, int|float $part) => [
            'totalCentavos' => $t,
            'quantidade' => $q,
            'ticketMedioCentavos' => self::ticketMedio($t, $q),
            'participacao' => $part,
        ];
        $canais = [];
        foreach (self::CANAIS as $c) {
            $t = $totais[$c] ?? ['totalCentavos' => 0, 'quantidade' => 0];
            $canais[$c] = $resumo($t['totalCentavos'], $t['quantidade'], $geralTotal > 0 ? $t['totalCentavos'] / $geralTotal : 0);
        }
        return ['canais' => $canais, 'geral' => $resumo($geralTotal, $geralQtd, $geralTotal > 0 ? 1 : 0)];
    }

    /**
     * @param list<array{data:string,canal:string,totalCentavos:int,quantidade:int}> $linhas
     * @return list<array>
     */
    public static function serieDiaria(array $p, array $linhas): array
    {
        $serie = [];
        foreach (self::diasDoPeriodo($p) as $d) {
            $serie[$d] = ['data' => $d, 'totalCentavos' => 0, 'quantidade' => 0, 'porCanal' => ['BALCAO' => 0, 'ATACADO' => 0, 'SITE' => 0]];
        }
        foreach ($linhas as $l) {
            if (!isset($serie[$l['data']])) {
                continue;
            }
            $serie[$l['data']]['totalCentavos'] = self::somar($serie[$l['data']]['totalCentavos'], $l['totalCentavos']);
            $serie[$l['data']]['quantidade'] = self::somar($serie[$l['data']]['quantidade'], $l['quantidade']);
            $serie[$l['data']]['porCanal'][$l['canal']] = self::somar($serie[$l['data']]['porCanal'][$l['canal']], $l['totalCentavos']);
        }
        return array_values($serie);
    }

    /** @param list<array> $linhas LinhaProdutoVendido */
    public static function agregarProdutos(array $linhas, ?string $canal = null): array
    {
        $mapa = [];
        foreach ($linhas as $l) {
            if ($canal !== null && $l['canal'] !== $canal) {
                continue;
            }
            $chave = $l['produtoId'] . '|' . $l['unidade'];
            if (!isset($mapa[$chave])) {
                $mapa[$chave] = [
                    'produtoId' => $l['produtoId'],
                    'codigo' => $l['codigo'],
                    'nome' => $l['nome'],
                    'unidade' => $l['unidade'],
                    'quantidadeMilesimos' => 0,
                    'valorCentavos' => 0,
                    'porCanal' => [
                        'BALCAO' => ['quantidadeMilesimos' => 0, 'valorCentavos' => 0],
                        'ATACADO' => ['quantidadeMilesimos' => 0, 'valorCentavos' => 0],
                        'SITE' => ['quantidadeMilesimos' => 0, 'valorCentavos' => 0],
                    ],
                ];
            }
            $p = &$mapa[$chave];
            $p['quantidadeMilesimos'] = self::somar($p['quantidadeMilesimos'], $l['quantidadeMilesimos']);
            $p['valorCentavos'] = self::somar($p['valorCentavos'], $l['valorCentavos']);
            $p['porCanal'][$l['canal']]['quantidadeMilesimos'] = self::somar($p['porCanal'][$l['canal']]['quantidadeMilesimos'], $l['quantidadeMilesimos']);
            $p['porCanal'][$l['canal']]['valorCentavos'] = self::somar($p['porCanal'][$l['canal']]['valorCentavos'], $l['valorCentavos']);
            unset($p);
        }
        return array_values(array_filter($mapa, static fn ($p) => $p['quantidadeMilesimos'] !== 0 || $p['valorCentavos'] !== 0));
    }

    /** Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true }). */
    public static function compararNome(string $a, string $b): int
    {
        static $col = null;
        if ($col === null && class_exists(\Collator::class)) {
            $col = new \Collator('pt_BR');
            $col->setStrength(\Collator::PRIMARY);
            $col->setAttribute(\Collator::NUMERIC_COLLATION, \Collator::ON);
        }
        if ($col !== null) {
            return (int) $col->compare($a, $b);
        }
        return strnatcmp(self::semAcento($a), self::semAcento($b));
    }

    /** Minúsculas e sem acento (normalize('NFD') + remover marcas). */
    public static function semAcento(string $t): string
    {
        if (class_exists(\Normalizer::class)) {
            $n = \Normalizer::normalize($t, \Normalizer::FORM_D);
            if (is_string($n)) {
                $t = preg_replace('/\p{Mn}/u', '', $n) ?? $t;
            }
        } else {
            $t = strtr($t, ['á' => 'a', 'à' => 'a', 'â' => 'a', 'ã' => 'a', 'ä' => 'a', 'é' => 'e', 'è' => 'e', 'ê' => 'e', 'ë' => 'e',
                'í' => 'i', 'ì' => 'i', 'î' => 'i', 'ï' => 'i', 'ó' => 'o', 'ò' => 'o', 'ô' => 'o', 'õ' => 'o', 'ö' => 'o',
                'ú' => 'u', 'ù' => 'u', 'û' => 'u', 'ü' => 'u', 'ç' => 'c', 'ñ' => 'n',
                'Á' => 'A', 'À' => 'A', 'Â' => 'A', 'Ã' => 'A', 'Ä' => 'A', 'É' => 'E', 'È' => 'E', 'Ê' => 'E', 'Ë' => 'E',
                'Í' => 'I', 'Ì' => 'I', 'Î' => 'I', 'Ï' => 'I', 'Ó' => 'O', 'Ò' => 'O', 'Ô' => 'O', 'Õ' => 'O', 'Ö' => 'O',
                'Ú' => 'U', 'Ù' => 'U', 'Û' => 'U', 'Ü' => 'U', 'Ç' => 'C', 'Ñ' => 'N']);
        }
        return mb_strtolower($t, 'UTF-8');
    }

    private static function ordemUnidade(string $u): int
    {
        if ($u === 'KG') {
            return -1;
        }
        $i = array_search($u, array_keys(self::UNIDADES), true);
        return $i === false ? 999 : (int) $i;
    }

    private static function sinal(int|float $x): int
    {
        return $x <=> 0;
    }

    public static function ordenarProdutos(array $lista, string $ordem): array
    {
        $porNome = static fn ($a, $b) => self::compararNome($a['nome'], $b['nome']);
        if ($ordem === 'nome') {
            usort($lista, $porNome);
        } elseif ($ordem === 'valor') {
            usort($lista, static fn ($a, $b) => self::sinal($b['valorCentavos'] - $a['valorCentavos']) ?: $porNome($a, $b));
        } else {
            usort($lista, static fn ($a, $b) => self::sinal(self::ordemUnidade($a['unidade']) - self::ordemUnidade($b['unidade']))
                ?: self::sinal($b['quantidadeMilesimos'] - $a['quantidadeMilesimos'])
                ?: $porNome($a, $b));
        }
        return $lista;
    }

    public static function maisVendidos(array $lista, int $n): array
    {
        $porValor = array_slice(self::ordenarProdutos($lista, 'valor'), 0, $n);
        $grupos = [];
        foreach (self::ordenarProdutos($lista, 'quantidade') as $p) {
            $grupos[$p['unidade']] ??= [];
            if (count($grupos[$p['unidade']]) < $n) {
                $grupos[$p['unidade']][] = $p;
            }
        }
        $porQuantidade = [];
        foreach ($grupos as $unidade => $produtos) {
            $porQuantidade[] = ['unidade' => (string) $unidade, 'produtos' => $produtos];
        }
        return ['porValor' => $porValor, 'porQuantidade' => $porQuantidade];
    }

    /** @return array{de:string,ate:string} */
    public static function periodoAnterior(array $p): array
    {
        $dias = self::validarPeriodo($p);
        return ['de' => Util::somarDias($p['de'], -$dias), 'ate' => Util::somarDias($p['de'], -1)];
    }

    /** @param array<string,int> $balcao */
    public static function separarAVistaFiado(array $balcao, int $siteCentavos, int $atacadoCentavos): array
    {
        $aVista = $balcao['DINHEIRO'] + $balcao['PIX'] + $balcao['CARTAO_DEBITO'] + $balcao['CARTAO_CREDITO'] + $siteCentavos;
        $fiado = $balcao['FIADO'] + $atacadoCentavos;
        $total = $aVista + $fiado;
        return ['aVistaCentavos' => $aVista, 'fiadoCentavos' => $fiado, 'fracaoFiado' => $total > 0 ? $fiado / $total : 0];
    }

    // ------------------------------------------------------------ CSV

    public static function centavosParaCsv(int $c): string
    {
        $abs = abs($c);
        return ($c < 0 ? '-' : '') . intdiv($abs, 100) . ',' . str_pad((string) ($abs % 100), 2, '0', STR_PAD_LEFT);
    }

    public static function milesimosParaCsv(int $q, string $unidade): string
    {
        $fracionavel = isset(self::UNIDADES[$unidade]) ? self::UNIDADES[$unidade]['fracionavel'] : true;
        if (!$fracionavel) {
            return (string) intdiv($q, 1000);
        }
        $abs = abs($q);
        return ($q < 0 ? '-' : '') . intdiv($abs, 1000) . ',' . str_pad((string) ($abs % 1000), 3, '0', STR_PAD_LEFT);
    }

    /** Número já formatado (não recebe a proteção contra fórmula). */
    public static function n(string $s): array
    {
        return ['numero' => $s];
    }

    private static function celulaCsv(string|array $c): string
    {
        $t = is_string($c) ? $c : $c['numero'];
        if (is_string($c) && preg_match('/^[=+\-@\t\r]/', $t)) {
            $t = "'" . $t;
        }
        return preg_match('/[";\r\n]/', $t) ? '"' . str_replace('"', '""', $t) . '"' : $t;
    }

    /** UTF-8 com BOM, ";" e CRLF (Excel em português). */
    public static function gerarCsv(array $linhas): string
    {
        $s = "\u{FEFF}";
        foreach ($linhas as $l) {
            $s .= implode(';', array_map([self::class, 'celulaCsv'], $l)) . "\r\n";
        }
        return $s;
    }

    public static function abreviacao(string $unidade): string
    {
        return isset(self::UNIDADES[$unidade]) ? self::UNIDADES[$unidade]['abreviacao'] : mb_strtolower($unidade, 'UTF-8');
    }

    public static function formatarDataBR(string $data): string
    {
        Util::somarDias($data, 0);
        [$a, $m, $d] = explode('-', $data);
        return "{$d}/{$m}/{$a}";
    }

    public static function csvProdutos(array $lista): string
    {
        $linhas = [['Código', 'Produto', 'Unidade', 'Qtd. balcão', 'Valor balcão (R$)', 'Qtd. site', 'Valor site (R$)', 'Qtd. total', 'Valor total (R$)']];
        $soma = ['BALCAO' => 0, 'SITE' => 0, 'total' => 0];
        foreach ($lista as $p) {
            $linhas[] = [
                $p['codigo'] === null ? '' : (string) $p['codigo'],
                $p['nome'],
                self::abreviacao($p['unidade']),
                self::n(self::milesimosParaCsv($p['porCanal']['BALCAO']['quantidadeMilesimos'], $p['unidade'])),
                self::n(self::centavosParaCsv($p['porCanal']['BALCAO']['valorCentavos'])),
                self::n(self::milesimosParaCsv($p['porCanal']['SITE']['quantidadeMilesimos'], $p['unidade'])),
                self::n(self::centavosParaCsv($p['porCanal']['SITE']['valorCentavos'])),
                self::n(self::milesimosParaCsv($p['quantidadeMilesimos'], $p['unidade'])),
                self::n(self::centavosParaCsv($p['valorCentavos'])),
            ];
            $soma['BALCAO'] = self::somar($soma['BALCAO'], $p['porCanal']['BALCAO']['valorCentavos']);
            $soma['SITE'] = self::somar($soma['SITE'], $p['porCanal']['SITE']['valorCentavos']);
            $soma['total'] = self::somar($soma['total'], $p['valorCentavos']);
        }
        $linhas[] = ['', 'Total', '', '', self::n(self::centavosParaCsv($soma['BALCAO'])), '', self::n(self::centavosParaCsv($soma['SITE'])), '', self::n(self::centavosParaCsv($soma['total']))];
        return self::gerarCsv($linhas);
    }

    public static function csvDias(array $serie): string
    {
        $n = static fn (int $c) => self::n(self::centavosParaCsv($c));
        $linhas = [['Data', 'Balcão (R$)', 'Atacado (R$)', 'Site (R$)', 'Total (R$)', 'Vendas']];
        $soma = ['BALCAO' => 0, 'ATACADO' => 0, 'SITE' => 0, 'total' => 0, 'qtd' => 0];
        foreach ($serie as $d) {
            $linhas[] = [self::formatarDataBR($d['data']), $n($d['porCanal']['BALCAO']), $n($d['porCanal']['ATACADO']), $n($d['porCanal']['SITE']), $n($d['totalCentavos']), self::n((string) $d['quantidade'])];
            foreach (self::CANAIS as $c) {
                $soma[$c] = self::somar($soma[$c], $d['porCanal'][$c]);
            }
            $soma['total'] = self::somar($soma['total'], $d['totalCentavos']);
            $soma['qtd'] = self::somar($soma['qtd'], $d['quantidade']);
        }
        $linhas[] = ['Total', $n($soma['BALCAO']), $n($soma['ATACADO']), $n($soma['SITE']), $n($soma['total']), self::n((string) $soma['qtd'])];
        return self::gerarCsv($linhas);
    }

    // ------------------------------------------------------------ margem (dominio/margem.ts)

    /**
     * Custo médio ponderado arredondado (meio para cima). Exato com inteiros; se as somas não cabem no int de 64 bits
     * (dado gigante no banco), cai para float e satura em MAX_SEGURO, sem erro (injecao-02-bypass).
     */
    public static function custoMedioDeSomas(int|float $somaCustoVezesMilesimos, int|float $somaMilesimos): ?int
    {
        if ($somaMilesimos <= 0) {
            return null;
        }
        if (is_int($somaCustoVezesMilesimos) && is_int($somaMilesimos)
            && abs($somaCustoVezesMilesimos) <= intdiv(PHP_INT_MAX - $somaMilesimos, 2) && $somaMilesimos <= intdiv(PHP_INT_MAX, 2)) {
            return self::limitar(self::divPiso(2 * $somaCustoVezesMilesimos + $somaMilesimos, 2 * $somaMilesimos));
        }
        return self::limitar(floor((float) $somaCustoVezesMilesimos / (float) $somaMilesimos + 0.5));
    }

    public static function custoEstimado(int $custoUnitario, int $quantidade): int
    {
        $produto = (float) $custoUnitario * (float) $quantidade;
        if (abs($produto) < 9.0e18) {
            return self::limitar(self::divPiso($custoUnitario * $quantidade + 500, 1000));
        }
        return self::limitar(floor(($produto + 500) / 1000));
    }

    /** @param array<string,int> $custos produtoId => custo médio */
    public static function montarMargem(array $vendidos, array $custos): array
    {
        $produtos = [];
        foreach ($vendidos as $p) {
            $base = [
                'produtoId' => $p['produtoId'],
                'codigo' => $p['codigo'],
                'nome' => $p['nome'],
                'unidade' => $p['unidade'],
                'quantidadeMilesimos' => $p['quantidadeMilesimos'],
                'receitaCentavos' => $p['valorCentavos'],
            ];
            if (!array_key_exists($p['produtoId'], $custos)) {
                $produtos[] = $base + [
                    'semCusto' => true,
                    'custoMedioUnitarioCentavos' => null,
                    'custoEstimadoCentavos' => null,
                    'lucroBrutoCentavos' => null,
                    'margem' => null,
                ];
                continue;
            }
            $custo = $custos[$p['produtoId']];
            $custoTotal = self::custoEstimado($custo, $p['quantidadeMilesimos']);
            $lucro = self::limitar($p['valorCentavos'] - $custoTotal);
            $produtos[] = $base + [
                'semCusto' => false,
                'custoMedioUnitarioCentavos' => $custo,
                'custoEstimadoCentavos' => $custoTotal,
                'lucroBrutoCentavos' => $lucro,
                'margem' => $p['valorCentavos'] > 0 ? $lucro / $p['valorCentavos'] : null,
            ];
        }
        usort($produtos, static fn ($a, $b) => ((int) $a['semCusto'] - (int) $b['semCusto'])
            ?: self::sinal(($b['lucroBrutoCentavos'] ?? $b['receitaCentavos']) - ($a['lucroBrutoCentavos'] ?? $a['receitaCentavos']))
            ?: self::compararNome($a['nome'], $b['nome']));

        $t = [
            'receitaCentavos' => 0,
            'receitaComCustoCentavos' => 0,
            'receitaSemCustoCentavos' => 0,
            'custoEstimadoCentavos' => 0,
            'lucroBrutoCentavos' => 0,
            'margem' => null,
            'produtosSemCusto' => 0,
        ];
        foreach ($produtos as $p) {
            $t['receitaCentavos'] = self::somar($t['receitaCentavos'], $p['receitaCentavos']);
            if ($p['semCusto']) {
                $t['receitaSemCustoCentavos'] = self::somar($t['receitaSemCustoCentavos'], $p['receitaCentavos']);
                $t['produtosSemCusto'] = self::somar($t['produtosSemCusto'], 1);
            } else {
                $t['receitaComCustoCentavos'] = self::somar($t['receitaComCustoCentavos'], $p['receitaCentavos']);
                $t['custoEstimadoCentavos'] = self::somar($t['custoEstimadoCentavos'], $p['custoEstimadoCentavos'] ?? 0);
                $t['lucroBrutoCentavos'] = self::somar($t['lucroBrutoCentavos'], $p['lucroBrutoCentavos'] ?? 0);
            }
        }
        if ($t['receitaComCustoCentavos'] > 0) {
            $t['margem'] = $t['lucroBrutoCentavos'] / $t['receitaComCustoCentavos'];
        }
        return ['produtos' => $produtos, 'totais' => $t];
    }

    /** 0.43679 → "43,7" (Math.round do JS: metade para cima). */
    public static function percentualParaCsv(int|float $fracao): string
    {
        $x = floor($fracao * 1000 + 0.5) / 10;
        return str_replace('.', ',', number_format($x, 1, '.', ''));
    }

    public static function csvMargem(array $r): string
    {
        $n = [self::class, 'n'];
        $linhas = [['Código', 'Produto', 'Unidade', 'Qtd. vendida', 'Receita (R$)', 'Custo médio (R$)', 'Custo estimado (R$)', 'Lucro bruto (R$)', 'Margem (%)']];
        foreach ($r['produtos'] as $p) {
            $base = [
                $p['codigo'] === null ? '' : (string) $p['codigo'],
                $p['nome'],
                self::abreviacao($p['unidade']),
                $n(self::milesimosParaCsv($p['quantidadeMilesimos'], $p['unidade'])),
                $n(self::centavosParaCsv($p['receitaCentavos'])),
            ];
            if ($p['semCusto']) {
                $linhas[] = [...$base, 'sem custo', '', '', ''];
            } else {
                $linhas[] = [
                    ...$base,
                    $n(self::centavosParaCsv($p['custoMedioUnitarioCentavos'] ?? 0)),
                    $n(self::centavosParaCsv($p['custoEstimadoCentavos'] ?? 0)),
                    $n(self::centavosParaCsv($p['lucroBrutoCentavos'] ?? 0)),
                    $p['margem'] === null ? '' : $n(self::percentualParaCsv($p['margem'])),
                ];
            }
        }
        $t = $r['totais'];
        $linhas[] = [
            '',
            'Total (só com custo)',
            '',
            '',
            $n(self::centavosParaCsv($t['receitaComCustoCentavos'])),
            '',
            $n(self::centavosParaCsv($t['custoEstimadoCentavos'])),
            $n(self::centavosParaCsv($t['lucroBrutoCentavos'])),
            $t['margem'] === null ? '' : $n(self::percentualParaCsv($t['margem'])),
        ];
        return self::gerarCsv($linhas);
    }
}
