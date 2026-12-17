<?php
declare(strict_types=1);

namespace Frutas\Servicos;

use Frutas\Dominio\Pix;
use Frutas\Nucleo\Banco;

/** Configuração da loja (migração 009) — cópia de apps/api/src/configLoja.ts. Chaves do array = camelCase do TS. */
final class ConfigLoja
{
    public static function ler(Banco $db): array
    {
        $l = $db->uma('SELECT * FROM config_loja WHERE id = 1');
        if ($l === null) {
            throw new \RuntimeException('config_loja sem a linha 1 (migração 009 não aplicada?)');
        }
        return [
            'nome' => $l['nome'],
            'descricao' => $l['descricao'],
            'whatsapp' => $l['whatsapp'],
            'endereco' => $l['endereco'],
            'cidade' => $l['cidade'],
            'horario' => $l['horario'],
            'cnpj' => $l['cnpj'],
            'politicaTroca' => $l['politica_troca'],
            'pixChave' => $l['pix_chave'],
            'pixTipoChave' => $l['pix_chave'] ? Pix::tipoChave($l['pix_chave']) : null,
            'pixNomeRecebedor' => $l['pix_nome_recebedor'],
            'retiradaAtiva' => (bool) $l['retirada_ativa'],
            'entregaAtiva' => (bool) $l['entrega_ativa'],
            'taxaEntregaFixaCentavos' => $l['taxa_entrega_fixa_centavos'] === null ? null : (int) $l['taxa_entrega_fixa_centavos'],
            'pedidoMinimoCentavos' => (int) $l['pedido_minimo_centavos'],
            'entregaObservacao' => $l['entrega_observacao'],
            'atualizadoEm' => $l['atualizado_em'],
        ];
    }

    private static function vazioParaNull(?string $v): ?string
    {
        return $v !== null && trim($v) !== '' ? trim($v) : null;
    }

    public static function salvar(Banco $db, array $c, string $usuarioId): array
    {
        $whats = self::vazioParaNull($c['whatsapp'] ?? null);
        $whats = $whats === null ? null : preg_replace('/\D/', '', $whats);
        $chave = self::vazioParaNull($c['pixChave'] ?? null);
        $db->executar(
            'UPDATE config_loja SET nome = ?, descricao = ?, whatsapp = ?, endereco = ?, cidade = ?, horario = ?, cnpj = ?,
                    politica_troca = ?, pix_chave = ?, pix_nome_recebedor = ?, retirada_ativa = ?, entrega_ativa = ?,
                    taxa_entrega_fixa_centavos = ?, pedido_minimo_centavos = ?, entrega_observacao = ?,
                    atualizado_em = NOW(3), atualizado_por = ?
              WHERE id = 1',
            [
                trim($c['nome']),
                self::vazioParaNull($c['descricao'] ?? null),
                $whats,
                self::vazioParaNull($c['endereco'] ?? null),
                self::vazioParaNull($c['cidade'] ?? null),
                self::vazioParaNull($c['horario'] ?? null),
                self::vazioParaNull($c['cnpj'] ?? null),
                self::vazioParaNull($c['politicaTroca'] ?? null),
                $chave !== null ? Pix::normalizarChave($chave) : null,
                self::vazioParaNull($c['pixNomeRecebedor'] ?? null),
                (bool) $c['retiradaAtiva'],
                (bool) $c['entregaAtiva'],
                $c['taxaEntregaFixaCentavos'] ?? null,
                (int) $c['pedidoMinimoCentavos'],
                self::vazioParaNull($c['entregaObservacao'] ?? null),
                $usuarioId,
            ],
        );
        return self::ler($db);
    }

    /** O que o SITE pode ver (lista branca): sem chave Pix, sem quem alterou. */
    public static function publica(array $c, array $pagamentos, int $prazoReservaMinutos): array
    {
        return [
            'nome' => $c['nome'],
            'descricao' => $c['descricao'],
            'whatsapp' => $c['whatsapp'],
            'endereco' => $c['endereco'],
            'horario' => $c['horario'],
            'cnpj' => $c['cnpj'],
            'politicaTroca' => $c['politicaTroca'],
            'pagamentos' => array_values($pagamentos),
            'prazoReservaMinutos' => $prazoReservaMinutos,
            'retiradaAtiva' => $c['retiradaAtiva'],
            'entregaAtiva' => $c['entregaAtiva'],
            'taxaEntregaCentavos' => $c['taxaEntregaFixaCentavos'],
            'pedidoMinimoCentavos' => $c['pedidoMinimoCentavos'],
            'entregaObservacao' => $c['entregaObservacao'],
        ];
    }
}
