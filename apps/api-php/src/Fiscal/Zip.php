<?php
declare(strict_types=1);

namespace Frutas\Fiscal;

/**
 * ZIP mínimo, sem compressão (método "stored") e sem extensão do PHP (apps/api/src/fiscal/zip.ts): CSV + XMLs da
 * exportação do mês para o contador. Não depende do ZipArchive (pode faltar na hospedagem compartilhada).
 * Nomes em UTF-8 (bit 11). Limites: menos de 65 535 arquivos e 4 GB.
 */
final class Zip
{
    /** @param list<array{nome:string,conteudo:string}> $arquivos */
    public static function gerar(array $arquivos, ?\DateTimeImmutable $quando = null): string
    {
        $q = ($quando ?? new \DateTimeImmutable('now'))->setTimezone(new \DateTimeZone('America/Sao_Paulo'));
        $ano = max(1980, (int) $q->format('Y'));
        $hora = ((int) $q->format('G') << 11) | ((int) $q->format('i') << 5) | intdiv((int) $q->format('s'), 2);
        $data = (($ano - 1980) << 9) | ((int) $q->format('n') << 5) | (int) $q->format('j');

        $locais = '';
        $centrais = '';
        foreach ($arquivos as $a) {
            $nome = $a['nome'];
            $dados = $a['conteudo'];
            $crc = crc32($dados);
            $tam = strlen($dados);
            $desloc = strlen($locais);
            $locais .= pack('VvvvvvVVVvv', 0x04034b50, 20, 0x0800, 0, $hora, $data, $crc, $tam, $tam, strlen($nome), 0) . $nome . $dados;
            $centrais .= pack('VvvvvvvVVVvvvvvVV', 0x02014b50, 20, 20, 0x0800, 0, $hora, $data, $crc, $tam, $tam, strlen($nome), 0, 0, 0, 0, 0, $desloc) . $nome;
        }
        $n = count($arquivos);
        $fim = pack('VvvvvVVv', 0x06054b50, 0, 0, $n, $n, strlen($centrais), strlen($locais), 0);
        return $locais . $centrais . $fim;
    }
}
