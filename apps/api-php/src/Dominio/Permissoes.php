<?php
declare(strict_types=1);

namespace Frutas\Dominio;

use Frutas\Nucleo\ErroValorInvalido;

/**
 * Perfis e permissões — CÓPIA de packages/dominio/src/permissoes.ts (a fonte da verdade continua lá; ao mudar uma,
 * mude a outra). CONFIRMADO: só ADMIN altera produto/preço. PROVISÓRIO (pendente=true): matriz fina (doc 16 §16.8, Q-020).
 */
final class Permissoes
{
    public const PERFIS = ['ADMIN', 'OPERADOR', 'CONSULTA'];

    /** acao => [perfis, pendente, descricao] — mesma ordem do TypeScript (a tela lista nesta ordem). */
    public const ACOES = [
        'produto.editar' => [['ADMIN'], false, 'Criar, alterar e excluir produtos e preços'],
        'produto.marcar_esgotado' => [['ADMIN', 'OPERADOR'], true, 'Marcar produto como esgotado'],
        'usuario.gerenciar' => [['ADMIN'], false, 'Criar e desativar logins'],
        'venda.registrar' => [['ADMIN', 'OPERADOR'], false, 'Vender no caixa'],
        'venda.desconto' => [['ADMIN'], true, 'Dar desconto'],
        'venda.cancelar' => [['ADMIN'], true, 'Cancelar venda concluída'],
        'estoque.compra' => [['ADMIN', 'OPERADOR'], true, 'Lançar compra / entrada'],
        'estoque.perda_ajuste' => [['ADMIN'], true, 'Lançar perda ou ajuste'],
        'atacado.lancar_entrega' => [['ADMIN', 'OPERADOR'], true, 'Lançar entrega de atacado'],
        'fiado.receber_pagamento' => [['ADMIN', 'OPERADOR'], true, 'Receber pagamento de fiado'],
        'fiado.estornar' => [['ADMIN'], true, 'Estornar lançamento de fiado'],
        'fiado.saldo_inicial' => [['ADMIN'], false, 'Lançar saldo inicial de dívida'],
        'cliente.editar' => [['ADMIN', 'OPERADOR'], true, 'Cadastrar e alterar clientes'],
        'consulta.relatorios' => [['ADMIN', 'CONSULTA'], true, 'Ver relatórios de vendas e valores'],
        'consulta.fiado' => [['ADMIN', 'OPERADOR', 'CONSULTA'], true, 'Ver extratos e dívidas'],
        'consulta.vendas' => [['ADMIN', 'OPERADOR', 'CONSULTA'], true, 'Ver vendas do balcão e totais do dia'],
        'consulta.catalogo' => [['ADMIN', 'OPERADOR', 'CONSULTA'], false, 'Ver produtos e preços'],
        'pedido.gerenciar' => [['ADMIN', 'OPERADOR'], true, 'Gerenciar pedidos do site'],
        'caixa.movimentar' => [['ADMIN', 'OPERADOR'], true, 'Abrir o caixa, fazer sangria e suprimento'],
        'caixa.fechar' => [['ADMIN', 'OPERADOR'], true, 'Fechar o caixa e conferir o dinheiro da gaveta'],
        'loja.configurar' => [['ADMIN'], false, 'Alterar dados da loja, chave Pix e regras de entrega'],
        'cupom.gerenciar' => [['ADMIN'], true, 'Criar e desativar cupons de desconto do site'],
        'pedido.confirmar_pagamento' => [['ADMIN'], true, 'Confirmar que o Pix do pedido do site caiu na conta'],
        'despesa.lancar' => [['ADMIN'], true, 'Lançar e estornar despesas da loja'],
        'venda.devolver' => [['ADMIN'], true, 'Devolver itens de venda concluída'],
        'fiscal.configurar' => [['ADMIN'], false, 'Configurar a emissão de nota fiscal (NFC-e)'],
        'fiscal.emitir' => [['ADMIN', 'OPERADOR'], true, 'Emitir NFC-e de uma venda'],
        'fiscal.consultar' => [['ADMIN', 'CONSULTA'], true, 'Ver notas fiscais e exportar para o contador'],
        'fiscal.cancelar' => [['ADMIN'], true, 'Cancelar NFC-e autorizada'],
    ];

    public static function ehPerfil(string $v): bool
    {
        return in_array($v, self::PERFIS, true);
    }

    public static function ehAcao(string $v): bool
    {
        return array_key_exists($v, self::ACOES);
    }

    public static function pode(string $perfil, string $acao): bool
    {
        if (!self::ehAcao($acao)) {
            throw new \LogicException("ação desconhecida: {$acao}");
        }
        return in_array($perfil, self::ACOES[$acao][0], true);
    }

    public static function ajustavel(string $acao): bool
    {
        return self::ACOES[$acao][1];
    }

    /** @param array<string, array<string, bool>> $ajustes perfil => acao => permitido */
    public static function podeComAjustes(array $ajustes, string $perfil, string $acao): bool
    {
        if ($perfil === 'ADMIN' || !self::ajustavel($acao)) {
            return self::pode($perfil, $acao);
        }
        return $ajustes[$perfil][$acao] ?? self::pode($perfil, $acao);
    }

    /** @return list<string> */
    public static function acoesPermitidas(array $ajustes, string $perfil): array
    {
        return array_values(array_filter(array_keys(self::ACOES), static fn ($a) => self::podeComAjustes($ajustes, $perfil, $a)));
    }

    public static function validarAjuste(string $perfil, string $acao): string
    {
        if ($perfil !== 'OPERADOR' && $perfil !== 'CONSULTA') {
            throw new ErroValorInvalido('só dá para ajustar as permissões de Operador e Consulta');
        }
        if (!self::ehAcao($acao)) {
            throw new ErroValorInvalido('ação desconhecida');
        }
        if (!self::ajustavel($acao)) {
            throw new ErroValorInvalido('esta permissão foi confirmada pela loja e não pode ser alterada aqui');
        }
        return $acao;
    }
}
