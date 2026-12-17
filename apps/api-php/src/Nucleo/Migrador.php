<?php
declare(strict_types=1);

namespace Frutas\Nucleo;

/** Aplica, em ordem, as migrações de apps/api-php/migracoes ainda não aplicadas (banco.ts → migrar()). */
final class Migrador
{
    public static function pasta(): string
    {
        return dirname(__DIR__, 2) . '/migracoes';
    }

    /** @return list<string> nomes aplicados agora */
    public static function migrar(Banco $banco): array
    {
        $banco->executar('CREATE TABLE IF NOT EXISTS schema_migracao (
            nome VARCHAR(191) PRIMARY KEY,
            aplicada_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
        $aplicadas = array_column($banco->query('SELECT nome FROM schema_migracao'), 'nome');
        $arquivos = glob(self::pasta() . '/*.sql') ?: [];
        sort($arquivos, SORT_STRING);
        $novas = [];
        foreach ($arquivos as $arq) {
            $nome = basename($arq);
            if (in_array($nome, $aplicadas, true)) {
                continue;
            }
            // DDL no MySQL faz commit implícito: cada comando vale sozinho. A migração só é marcada no fim.
            foreach (self::dividir((string) file_get_contents($arq)) as $comando) {
                $banco->executar($comando);
            }
            $banco->executar('INSERT INTO schema_migracao (nome) VALUES (?)', [$nome]);
            $novas[] = $nome;
        }
        return $novas;
    }

    /** @return list<string> */
    public static function dividir(string $sql): array
    {
        $partes = preg_split('/;\s*(?:\r?\n|$)/', $sql) ?: [];
        $saida = [];
        foreach ($partes as $p) {
            $p = trim((string) preg_replace('/^\s*--.*$/m', '', $p));
            if ($p !== '') {
                $saida[] = $p;
            }
        }
        return $saida;
    }
}
