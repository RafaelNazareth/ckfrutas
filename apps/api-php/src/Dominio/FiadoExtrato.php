<?php
declare(strict_types=1);

namespace Frutas\Dominio;

use Frutas\Nucleo\Util;

/**
 * Fiado como livro de lançamentos (cópia de packages/dominio/src/fiado.ts, a fonte continua lá).
 * Ciclo semanal do atacado: TERÇA (inclusive) até a TERÇA seguinte (exclusive); pagamento na segunda.
 */
final class FiadoExtrato
{
    public const TIPOS = ['SALDO_INICIAL', 'DEBITO', 'PAGAMENTO', 'ESTORNO_PAGAMENTO', 'ESTORNO_DEBITO'];

    public static function sinal(string $tipo): int
    {
        return $tipo === 'PAGAMENTO' || $tipo === 'ESTORNO_DEBITO' ? -1 : 1;
    }

    /**
     * Somas saturadas em ±2^53−1 (RelatoriosDominio::somar): valor gigante já gravado no banco (importação, versão
     * antiga) não pode virar float e dar 500 no extrato (achado injecao-02-extrato).
     * @param list<array{tipo:string,valor:int}> $lancamentos
     */
    public static function saldoDevedor(array $lancamentos): int
    {
        $s = 0;
        foreach ($lancamentos as $l) {
            $v = RelatoriosDominio::limitar($l['valor']);
            $s = RelatoriosDominio::somar($s, self::sinal($l['tipo']) < 0 ? -$v : $v);
        }
        return $s;
    }

    /** Ciclo que contém a data local 'AAAA-MM-DD'. */
    public static function cicloSemanal(string $data): array
    {
        $dow = Util::diaDaSemana($data);
        $inicio = Util::somarDias($data, -(($dow - 2 + 7) % 7));
        return [
            'inicio' => $inicio,
            'fimExclusivo' => Util::somarDias($inicio, 7),
            'ultimoDiaEntregas' => Util::somarDias($inicio, 5),
            'diaPagamento' => Util::somarDias($inicio, 6),
        ];
    }

    /**
     * Extrato do ciclo que contém $dataReferencia (gerarExtratoSemanal do domínio).
     * @param list<array{clienteId:string,tipo:string,valor:int,ocorridoEm:string}> $lancamentos
     */
    public static function gerar(string $clienteId, array $lancamentos, string $dataReferencia): array
    {
        $ciclo = self::cicloSemanal($dataReferencia);
        $anteriores = [];
        $doCiclo = [];
        foreach ($lancamentos as $l) {
            if ($l['clienteId'] !== $clienteId) {
                continue;
            }
            $dia = Util::dataLocal($l['ocorridoEm']);
            if ($dia < $ciclo['inicio']) {
                $anteriores[] = $l;
            } elseif ($dia < $ciclo['fimExclusivo']) {
                $doCiclo[] = $l;
            }
        }
        $ms = static fn (array $l): int => (int) Util::instante($l['ocorridoEm'])->format('Uv');
        usort($doCiclo, static fn ($a, $b) => $ms($a) <=> $ms($b));
        $saldoAnterior = self::saldoDevedor($anteriores);
        $soma = static function (string ...$tipos) use ($doCiclo): int {
            $s = 0;
            foreach ($doCiclo as $l) {
                if (in_array($l['tipo'], $tipos, true)) {
                    $s = RelatoriosDominio::somar($s, $l['valor']);
                }
            }
            return $s;
        };
        $totalEntregas = $soma('DEBITO', 'SALDO_INICIAL');
        $totalEstornosEntrega = $soma('ESTORNO_DEBITO');
        $totalPagamentos = $soma('PAGAMENTO');
        $totalEstornosPagamento = $soma('ESTORNO_PAGAMENTO');
        $totalDebitos = RelatoriosDominio::somar($totalEntregas, -$totalEstornosEntrega);
        $totalCreditos = RelatoriosDominio::somar($totalPagamentos, -$totalEstornosPagamento);
        return [
            'clienteId' => $clienteId,
            'ciclo' => $ciclo,
            'saldoAnterior' => $saldoAnterior,
            'lancamentos' => $doCiclo,
            'totalDebitos' => $totalDebitos,
            'totalCreditos' => $totalCreditos,
            'totalEntregas' => $totalEntregas,
            'totalEstornosEntrega' => $totalEstornosEntrega,
            'totalPagamentos' => $totalPagamentos,
            'totalEstornosPagamento' => $totalEstornosPagamento,
            'saldoFinal' => RelatoriosDominio::somar($saldoAnterior, $totalDebitos, -$totalCreditos),
        ];
    }
}
