<?php
declare(strict_types=1);

namespace Frutas\Dominio;

use Frutas\Nucleo\ErroValorInvalido;
use Frutas\Nucleo\Util;

/**
 * NFC-e (modelo 65, SEFAZ-SP): cópia em PHP das regras de packages/dominio/src/fiscal.ts que o SERVIDOR usa
 * (a fonte continua lá). Tudo marcado PROVISÓRIO depende do contador (perguntas Q-FIS-xx do doc 31).
 * Também traz os auxiliares de CSV/período de relatorios.ts que a exportação fiscal usa.
 */
final class Fiscal
{
    public const AMBIENTES = ['TESTE', 'HOMOLOGACAO', 'PRODUCAO'];

    public const ROTULO_AMBIENTE = [
        'TESTE' => 'Teste (nota simulada, sem valor fiscal)',
        'HOMOLOGACAO' => 'Homologação da SEFAZ (sem valor fiscal)',
        'PRODUCAO' => 'Produção (nota de verdade)',
    ];

    public const STATUS_NOTA = ['PENDENTE', 'AUTORIZADA', 'REJEITADA', 'CANCELADA', 'CONTINGENCIA'];

    public const ROTULO_STATUS_NOTA = [
        'PENDENTE' => 'Pendente',
        'AUTORIZADA' => 'Autorizada',
        'REJEITADA' => 'Rejeitada',
        'CANCELADA' => 'Cancelada',
        'CONTINGENCIA' => 'Em contingência',
    ];

    /** CSOSN (Simples Nacional). Lista de TEXTO (chave numérica viraria int no array do PHP). */
    public const CSOSN = ['101', '102', '103', '201', '202', '203', '300', '400', '500', '900'];
    /** CST do ICMS (regime normal). */
    public const CST_ICMS = ['00', '10', '20', '30', '40', '41', '50', '51', '60', '70', '90'];

    /** Forma de pagamento → tPag. PROVISÓRIO: Q-FIS-05 (FIADO = 05 crédito loja; PIX = 17 dinâmico). */
    public const TPAG = ['DINHEIRO' => '01', 'CARTAO_CREDITO' => '03', 'CARTAO_DEBITO' => '04', 'FIADO' => '05', 'PIX' => '17'];

    private const UNIDADE_COMERCIAL = ['UN' => 'UN', 'KG' => 'KG', 'BANDEJA' => 'BDJ', 'CAIXA' => 'CX', 'COPO' => 'COPO', 'GARRAFA' => 'GF', 'DUZIA' => 'DZ'];

    public const MAXIMO_ITENS_NOTA = 990;
    public const MAXIMO_NUMERO_NOTA = 999999999;
    /** PROVISÓRIO: Q-FIS-04. */
    public const SERIE_MAXIMA = 889;
    /** PROVISÓRIO: Q-FIS-06. */
    public const PRAZO_CANCELAMENTO_MINUTOS = 30;
    public const MAXIMO_DIAS_RELATORIO = 400;

    // ---------------------------------------------------------------- auxiliares

    private static function limpar(string $t): string
    {
        return (string) preg_replace('/[\s.\-\/]/u', '', $t);
    }

    /** trim() do JS (inclui espaços Unicode). */
    public static function aparar(string $s): string
    {
        return (string) (preg_replace('/^[\s\x{FEFF}\x{A0}]+|[\s\x{FEFF}\x{A0}]+$/u', '', $s) ?? $s);
    }

    private static function todosIguais(string $t): bool
    {
        return (bool) preg_match('/^(.)\1+$/', $t);
    }

    public static function ehCrt(mixed $v): bool
    {
        return in_array($v, [1, 2, 3, 4], true);
    }

    public static function crtUsaCsosn(int $crt): bool
    {
        return $crt === 1 || $crt === 4;
    }

    public static function ehCsosn(string $c): bool
    {
        return in_array($c, self::CSOSN, true);
    }

    public static function ehCstIcms(string $c): bool
    {
        return in_array($c, self::CST_ICMS, true);
    }

    public static function situacaoCombinaComCrt(string $codigo, int $crt): bool
    {
        return self::crtUsaCsosn($crt) ? self::ehCsosn($codigo) : self::ehCstIcms($codigo);
    }

    public static function unidadeComercial(string $unidade): string
    {
        return self::UNIDADE_COMERCIAL[$unidade] ?? mb_strtoupper(mb_substr($unidade, 0, 6, 'UTF-8'), 'UTF-8');
    }

    /** 1350 milésimos → "1.3500". */
    public static function quantidadeComercial(int $q): string
    {
        if ($q <= 0) {
            throw new ErroValorInvalido('quantidade inválida para a nota');
        }
        return intdiv($q, 1000) . '.' . str_pad((string) ($q % 1000), 3, '0', STR_PAD_LEFT) . '0';
    }

    // ---------------------------------------------------------------- códigos do produto

    public static function normalizarNcm(string $texto): string
    {
        $n = self::limpar($texto);
        if (!preg_match('/^\d{8}$/', $n)) {
            throw new ErroValorInvalido('NCM deve ter 8 dígitos (ex.: 0803.90.00)');
        }
        return $n;
    }

    public static function normalizarCfop(string $texto): string
    {
        $c = self::limpar($texto);
        if (!preg_match('/^\d{4}$/', $c)) {
            throw new ErroValorInvalido('CFOP deve ter 4 dígitos (ex.: 5102)');
        }
        if (!str_starts_with($c, '5')) {
            throw new ErroValorInvalido('na NFC-e o CFOP é de saída dentro do estado (começa com 5)');
        }
        return $c;
    }

    public static function normalizarSituacaoTributaria(string $texto, ?int $crt = null): string
    {
        $c = self::limpar($texto);
        if (!self::ehCsosn($c) && !self::ehCstIcms($c)) {
            throw new ErroValorInvalido('CSOSN (3 dígitos, ex.: 102) ou CST do ICMS (2 dígitos, ex.: 40) inválido');
        }
        if ($crt !== null && !self::situacaoCombinaComCrt($c, $crt)) {
            throw new ErroValorInvalido(self::crtUsaCsosn($crt) ? 'no Simples Nacional/MEI use o CSOSN (3 dígitos)' : 'no regime normal use o CST do ICMS (2 dígitos)');
        }
        return $c;
    }

    public static function validarOrigem(int|float $origem): int
    {
        if (!is_int($origem) || $origem < 0 || $origem > 8) {
            throw new ErroValorInvalido('origem da mercadoria vai de 0 a 8');
        }
        return $origem;
    }

    // ---------------------------------------------------------------- dados fiscais

    /** @return array{ncm:?string,cfop:?string,situacaoTributaria:?string,origem:?int} */
    public static function dadosFiscaisEfetivos(?array $produto, ?array $categoria): array
    {
        $p = $produto ?? [];
        $c = $categoria ?? [];
        return [
            'ncm' => $p['ncm'] ?? $c['ncm'] ?? null,
            'cfop' => $p['cfop'] ?? $c['cfop'] ?? null,
            'situacaoTributaria' => $p['situacaoTributaria'] ?? $c['situacaoTributaria'] ?? null,
            'origem' => $p['origem'] ?? $c['origem'] ?? null,
        ];
    }

    public static function normalizarDadosFiscais(array $d, ?int $crt): array
    {
        $vazio = static fn ($t) => self::aparar((string) ($t ?? '')) === '';
        return [
            'ncm' => $vazio($d['ncm'] ?? null) ? null : self::normalizarNcm($d['ncm']),
            'cfop' => $vazio($d['cfop'] ?? null) ? null : self::normalizarCfop($d['cfop']),
            'situacaoTributaria' => $vazio($d['situacaoTributaria'] ?? null) ? null : self::normalizarSituacaoTributaria($d['situacaoTributaria'], $crt),
            'origem' => ($d['origem'] ?? null) === null ? null : self::validarOrigem($d['origem']),
        ];
    }

    /** @return list<string> */
    public static function faltandoDadosFiscais(array $d, ?int $crt): array
    {
        $falta = [];
        if (!$d['ncm']) {
            $falta[] = 'NCM';
        }
        if (!$d['cfop']) {
            $falta[] = 'CFOP';
        }
        if (!$d['situacaoTributaria']) {
            $falta[] = 'CSOSN/CST';
        } elseif ($crt !== null && !self::situacaoCombinaComCrt($d['situacaoTributaria'], $crt)) {
            $falta[] = self::crtUsaCsosn($crt) ? 'CSOSN (está com CST)' : 'CST (está com CSOSN)';
        }
        if ($d['origem'] === null) {
            $falta[] = 'origem';
        }
        return $falta;
    }

    /** @param list<array{id:string,nome:string,codigoCurto:?int,fiscal:array}> $produtos */
    public static function produtosSemDadosFiscais(array $produtos, ?int $crt): array
    {
        $saida = [];
        foreach ($produtos as $p) {
            $f = self::faltandoDadosFiscais($p['fiscal'], $crt);
            if ($f) {
                $saida[] = ['id' => $p['id'], 'nome' => $p['nome'], 'codigoCurto' => $p['codigoCurto'], 'faltando' => $f];
            }
        }
        return $saida;
    }

    // ---------------------------------------------------------------- CPF / CNPJ / IE

    public static function cpfValido(string $texto): bool
    {
        $d = (string) preg_replace('/\D/', '', $texto);
        if (strlen($d) !== 11 || self::todosIguais($d)) {
            return false;
        }
        $dv = static function (int $n) use ($d): int {
            $soma = 0;
            for ($i = 0; $i < $n; $i++) {
                $soma += (int) $d[$i] * ($n + 1 - $i);
            }
            $r = ($soma * 10) % 11;
            return $r === 10 ? 0 : $r;
        };
        return $dv(9) === (int) $d[9] && $dv(10) === (int) $d[10];
    }

    /** CNPJ numérico ou alfanumérico (IN RFB 2.229/2024). */
    public static function cnpjValido(string $texto): bool
    {
        $c = (string) preg_replace('/[.\-\/\s]/', '', strtoupper($texto));
        if (!preg_match('/^[0-9A-Z]{12}\d{2}$/', $c) || self::todosIguais($c)) {
            return false;
        }
        $dv = static function (int $n) use ($c): int {
            $pesos = $n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
            $soma = 0;
            for ($i = 0; $i < $n; $i++) {
                $soma += (ord($c[$i]) - 48) * $pesos[$i];
            }
            $r = $soma % 11;
            return $r < 2 ? 0 : 11 - $r;
        };
        return $dv(12) === (int) $c[12] && $dv(13) === (int) $c[13];
    }

    /** @return array{tipo:string,numero:string}|null */
    public static function normalizarDocumentoConsumidor(?string $texto): ?array
    {
        $t = (string) preg_replace('/[.\-\/\s]/u', '', mb_strtoupper($texto ?? '', 'UTF-8'));
        if ($t === '') {
            return null;
        }
        if (preg_match('/^\d{11}$/', $t)) {
            if (!self::cpfValido($t)) {
                throw new ErroValorInvalido('CPF inválido: confira os números');
            }
            return ['tipo' => 'CPF', 'numero' => $t];
        }
        if (mb_strlen($t, 'UTF-8') === 14) {
            if (!self::cnpjValido($t)) {
                throw new ErroValorInvalido('CNPJ inválido: confira os números');
            }
            return ['tipo' => 'CNPJ', 'numero' => $t];
        }
        throw new ErroValorInvalido('informe um CPF (11 dígitos) ou CNPJ (14 caracteres)');
    }

    public static function formatarDocumento(array $d): string
    {
        $n = $d['numero'];
        return $d['tipo'] === 'CPF'
            ? substr($n, 0, 3) . '.' . substr($n, 3, 3) . '.' . substr($n, 6, 3) . '-' . substr($n, 9)
            : substr($n, 0, 2) . '.' . substr($n, 2, 3) . '.' . substr($n, 5, 3) . '/' . substr($n, 8, 4) . '-' . substr($n, 12);
    }

    public static function ieSpValida(string $texto): bool
    {
        $d = (string) preg_replace('/\D/', '', $texto);
        if (strlen($d) !== 12) {
            return false;
        }
        $n = array_map('intval', str_split($d));
        $p1 = [1, 3, 4, 5, 6, 7, 8, 10];
        $s1 = 0;
        foreach ($p1 as $i => $p) {
            $s1 += $p * $n[$i];
        }
        $p2 = [3, 2, 10, 9, 8, 7, 6, 5, 4, 3, 2];
        $s2 = 0;
        foreach ($p2 as $i => $p) {
            $s2 += $p * $n[$i];
        }
        return ($s1 % 11) % 10 === $n[8] && ($s2 % 11) % 10 === $n[11];
    }

    // ---------------------------------------------------------------- configuração

    /**
     * @param array{ambiente:string,cnpj:?string,inscricaoEstadual:?string,razaoSocial:?string,crt:?int,serie:int,proximoNumero:int,cscId:?string} $c
     */
    public static function validarConfiguracaoFiscal(array $c): array
    {
        if (!in_array($c['ambiente'], self::AMBIENTES, true)) {
            throw new ErroValorInvalido('ambiente fiscal inválido');
        }
        if ($c['crt'] !== null && !self::ehCrt($c['crt'])) {
            throw new ErroValorInvalido('regime tributário (CRT) vai de 1 a 4');
        }
        $cnpj = null;
        if ($c['cnpj'] !== null && self::aparar($c['cnpj']) !== '') {
            $cnpj = (string) preg_replace('/[.\-\/\s]/u', '', mb_strtoupper($c['cnpj'], 'UTF-8'));
            if (!self::cnpjValido($cnpj)) {
                throw new ErroValorInvalido('CNPJ da loja inválido: confira os números');
            }
        }
        $ie = null;
        if ($c['inscricaoEstadual'] !== null && self::aparar($c['inscricaoEstadual']) !== '') {
            $ie = (string) preg_replace('/\D/', '', $c['inscricaoEstadual']);
            if (!self::ieSpValida($ie)) {
                throw new ErroValorInvalido('inscrição estadual de SP inválida (12 dígitos): confira os números');
            }
        }
        if ($c['serie'] < 1 || $c['serie'] > self::SERIE_MAXIMA) {
            throw new ErroValorInvalido('série da NFC-e vai de 1 a ' . self::SERIE_MAXIMA);
        }
        if ($c['proximoNumero'] < 1 || $c['proximoNumero'] > self::MAXIMO_NUMERO_NOTA) {
            throw new ErroValorInvalido('próximo número da nota vai de 1 a 999.999.999');
        }
        $cscId = $c['cscId'] !== null && self::aparar($c['cscId']) !== '' ? self::aparar($c['cscId']) : null;
        if ($cscId !== null && !preg_match('/^\d{1,6}$/', $cscId)) {
            throw new ErroValorInvalido('identificador do CSC: só números (até 6 dígitos)');
        }
        $razao = $c['razaoSocial'] !== null && self::aparar($c['razaoSocial']) !== '' ? mb_substr(self::aparar($c['razaoSocial']), 0, 120, 'UTF-8') : null;
        return [
            'ambiente' => $c['ambiente'], 'cnpj' => $cnpj, 'inscricaoEstadual' => $ie, 'razaoSocial' => $razao,
            'crt' => $c['crt'], 'serie' => $c['serie'], 'proximoNumero' => $c['proximoNumero'], 'cscId' => $cscId,
        ];
    }

    /**
     * O que falta para emitir nota DE VERDADE (doc 31).
     * @param array{config:array,emissorSimulado:bool,cscConfigurado:bool,certificadoConfigurado:bool,produtosSemDadosFiscais:int} $s
     */
    public static function checklistFiscal(array $s): array
    {
        $c = $s['config'];
        $n = $s['produtosSemDadosFiscais'];
        return [
            ['chave' => 'crt', 'texto' => 'Regime tributário (CRT)', 'ok' => $c['crt'] !== null, 'dica' => 'Contador informa (Simples Nacional, MEI ou regime normal).'],
            ['chave' => 'cnpj', 'texto' => 'CNPJ e razão social da loja', 'ok' => !empty($c['cnpj']) && !empty($c['razaoSocial']), 'dica' => 'Do cartão CNPJ da empresa.'],
            ['chave' => 'ie', 'texto' => 'Inscrição estadual (SP)', 'ok' => !empty($c['inscricaoEstadual']), 'dica' => 'Contador informa; precisa estar habilitada para NFC-e na SEFAZ-SP.'],
            ['chave' => 'csc', 'texto' => 'CSC (código de segurança do contribuinte)', 'ok' => !empty($c['cscId']) && $s['cscConfigurado'], 'dica' => 'Gerado no site da SEFAZ-SP; o identificador vai aqui e o código no servidor (FISCAL_CSC).'],
            ['chave' => 'certificado', 'texto' => 'Certificado digital A1', 'ok' => $s['certificadoConfigurado'], 'dica' => 'Comprado numa certificadora; fica no servidor ou no provedor, nunca no banco.'],
            ['chave' => 'produtos', 'texto' => 'NCM, CFOP e CSOSN/CST dos produtos', 'ok' => $n === 0, 'dica' => "Contador define por categoria ou produto ({$n} produto(s) incompleto(s))."],
            ['chave' => 'emissor', 'texto' => 'Provedor de emissão contratado', 'ok' => !$s['emissorSimulado'], 'dica' => 'Escolher Focus NFe, PlugNotas ou NFE.io e configurar FISCAL_EMISSOR no servidor.'],
            ['chave' => 'ambiente', 'texto' => 'Ambiente homologação ou produção', 'ok' => $c['ambiente'] !== 'TESTE', 'dica' => 'Primeiro homologação (testes na SEFAZ), depois produção.'],
        ];
    }

    // ---------------------------------------------------------------- quais vendas podem emitir

    /** @param list<array{status:string,ambiente:string,numero:int}> $notas */
    public static function motivoNaoPodeEmitir(array $venda, array $notas, string $ambiente): ?string
    {
        if ($venda['status'] !== 'CONCLUIDA') {
            return 'venda cancelada não emite nota';
        }
        if ($venda['totalCentavos'] <= 0) {
            return 'venda sem valor não emite nota';
        }
        if ($venda['quantidadeItens'] === 0) {
            return 'venda sem itens não emite nota';
        }
        if ($venda['quantidadeItens'] > self::MAXIMO_ITENS_NOTA) {
            return 'a NFC-e aceita no máximo ' . self::MAXIMO_ITENS_NOTA . ' itens';
        }
        foreach ($notas as $n) {
            if ($n['ambiente'] === $ambiente && ($n['status'] === 'AUTORIZADA' || $n['status'] === 'CONTINGENCIA')) {
                return "esta venda já tem nota emitida (nº {$n['numero']})";
            }
        }
        return null;
    }

    public static function exigirPodeEmitir(array $venda, array $notas, string $ambiente): void
    {
        $m = self::motivoNaoPodeEmitir($venda, $notas, $ambiente);
        if ($m !== null) {
            throw new ErroValorInvalido($m);
        }
    }

    // ---------------------------------------------------------------- pedido de nota

    /** Rateia o desconto proporcional ao valor (maiores restos; soma exata). @return list<int> */
    public static function ratearDesconto(array $valores, int $desconto): array
    {
        $soma = array_sum($valores);
        if ($desconto < 0) {
            throw new ErroValorInvalido('desconto deve ser inteiro e não negativo');
        }
        if ($desconto > $soma) {
            throw new ErroValorInvalido('desconto maior que o valor dos itens');
        }
        if ($desconto === 0 || $soma === 0) {
            return array_map(static fn () => 0, $valores);
        }
        $partes = [];
        foreach (array_values($valores) as $i => $v) {
            $bruto = $v * $desconto;
            $partes[] = ['i' => $i, 'base' => intdiv($bruto, $soma), 'resto' => $bruto % $soma];
        }
        $faltam = $desconto - array_sum(array_column($partes, 'base'));
        $ordem = $partes;
        usort($ordem, static fn ($a, $b) => ($b['resto'] <=> $a['resto']) ?: ($a['i'] <=> $b['i']));
        foreach ($ordem as $p) {
            if ($faltam <= 0) {
                break;
            }
            $partes[$p['i']]['base'] += 1;
            $faltam -= 1;
        }
        return array_column($partes, 'base');
    }

    /**
     * Monta o "pedido de nota" (o que vai para o emissor) a partir da venda. Não inventa código fiscal.
     * @param array{id:string,status:string,totalCentavos:int,descontoCentavos:int,quantidadeItens:int,itens:list<array>,pagamentos:list<array>} $venda
     */
    public static function montarPedidoNota(array $venda, ?array $consumidor, ?int $crt): array
    {
        if (count($venda['itens']) !== $venda['quantidadeItens']) {
            throw new ErroValorInvalido('itens da venda incompletos');
        }
        $totalProdutos = array_sum(array_column($venda['itens'], 'subtotalCentavos'));
        if ($totalProdutos - $venda['descontoCentavos'] !== $venda['totalCentavos']) {
            throw new ErroValorInvalido('total da venda não confere com os itens e o desconto');
        }
        $descontos = self::ratearDesconto(array_column($venda['itens'], 'subtotalCentavos'), $venda['descontoCentavos']);
        $itens = [];
        foreach ($venda['itens'] as $n => $i) {
            $itens[] = [
                'numero' => $n + 1,
                'codigo' => $i['codigoCurto'] === null ? substr($i['produtoId'], 0, 60) : (string) $i['codigoCurto'],
                'descricao' => mb_substr(self::aparar($i['nome']), 0, 120, 'UTF-8'),
                'ncm' => $i['fiscal']['ncm'],
                'cfop' => $i['fiscal']['cfop'],
                'situacaoTributaria' => $i['fiscal']['situacaoTributaria'],
                'origem' => $i['fiscal']['origem'],
                'unidadeComercial' => self::unidadeComercial($i['unidade']),
                'quantidadeMilesimos' => $i['quantidadeMilesimos'],
                'quantidadeComercial' => self::quantidadeComercial($i['quantidadeMilesimos']),
                'valorUnitarioCentavos' => $i['precoUnitarioCentavos'],
                'valorBrutoCentavos' => $i['subtotalCentavos'],
                'descontoCentavos' => $descontos[$n],
                'valorLiquidoCentavos' => $i['subtotalCentavos'] - $descontos[$n],
            ];
        }
        $pagamentos = [];
        $pago = 0;
        foreach ($venda['pagamentos'] as $p) {
            $valor = $p['forma'] === 'DINHEIRO' && ($p['recebidoCentavos'] ?? null) !== null ? $p['recebidoCentavos'] : $p['valorCentavos'];
            $pago += $valor;
            $pagamentos[] = [
                'tPag' => self::TPAG[$p['forma']] ?? null,
                'forma' => $p['forma'],
                'valorCentavos' => $valor,
                'cartaoNaoIntegrado' => $p['forma'] === 'CARTAO_CREDITO' || $p['forma'] === 'CARTAO_DEBITO',
            ];
        }
        $troco = $pago - $venda['totalCentavos'];
        if ($troco < 0) {
            throw new ErroValorInvalido('pagamentos da venda não cobrem o total');
        }
        $pendencias = [];
        foreach ($itens as $i) {
            $f = self::faltandoDadosFiscais(['ncm' => $i['ncm'], 'cfop' => $i['cfop'], 'situacaoTributaria' => $i['situacaoTributaria'], 'origem' => $i['origem']], $crt);
            if ($f) {
                $pendencias[] = ['numero' => $i['numero'], 'descricao' => $i['descricao'], 'faltando' => $f];
            }
        }
        return [
            'vendaId' => $venda['id'],
            'consumidor' => $consumidor,
            'itens' => $itens,
            'pagamentos' => $pagamentos,
            'totalProdutosCentavos' => $totalProdutos,
            'descontoCentavos' => $venda['descontoCentavos'],
            'totalCentavos' => $venda['totalCentavos'],
            'trocoCentavos' => $troco,
            'pendencias' => $pendencias,
        ];
    }

    // ---------------------------------------------------------------- chave de acesso

    public static function digitoChaveAcesso(string $chave43): int
    {
        if (!preg_match('/^[0-9A-Z]{43}$/', $chave43)) {
            throw new ErroValorInvalido('chave de acesso sem o dígito deve ter 43 caracteres');
        }
        $soma = 0;
        $peso = 2;
        for ($i = 42; $i >= 0; $i--) {
            $soma += (ord($chave43[$i]) - 48) * $peso;
            $peso = $peso === 9 ? 2 : $peso + 1;
        }
        $r = $soma % 11;
        return $r < 2 ? 0 : 11 - $r;
    }

    /** @param array{uf:string,anoMes:string,cnpj:string,modelo:string,serie:int,numero:int,tipoEmissao:int,codigoNumerico:string} $p */
    public static function montarChaveAcesso(array $p): string
    {
        $base = str_pad($p['uf'], 2, '0', STR_PAD_LEFT)
            . $p['anoMes']
            . str_pad(strtoupper($p['cnpj']), 14, '0', STR_PAD_LEFT)
            . $p['modelo']
            . str_pad((string) $p['serie'], 3, '0', STR_PAD_LEFT)
            . str_pad((string) $p['numero'], 9, '0', STR_PAD_LEFT)
            . (string) $p['tipoEmissao']
            . str_pad($p['codigoNumerico'], 8, '0', STR_PAD_LEFT);
        return $base . self::digitoChaveAcesso($base);
    }

    // ---------------------------------------------------------------- cancelamento

    public static function validarJustificativaCancelamento(string $texto): string
    {
        $t = (string) preg_replace('/\s+/u', ' ', self::aparar($texto));
        $n = mb_strlen($t, 'UTF-8');
        if ($n < 15) {
            throw new ErroValorInvalido('a justificativa do cancelamento precisa de pelo menos 15 caracteres');
        }
        if ($n > 255) {
            throw new ErroValorInvalido('a justificativa do cancelamento pode ter no máximo 255 caracteres');
        }
        return $t;
    }

    /** Só avisa (PROVISÓRIO: Q-FIS-06); quem recusa é a SEFAZ. */
    public static function cancelamentoForaDoPrazo(string $autorizadaEmIso, ?\DateTimeImmutable $agora = null): bool
    {
        $t = Util::instante($autorizadaEmIso);
        if ($t === null) {
            return false;
        }
        $agora ??= Util::agora();
        $ms = ((float) $agora->format('U.v') - (float) $t->format('U.v')) * 1000;
        return $ms > self::PRAZO_CANCELAMENTO_MINUTOS * 60000;
    }

    public static function podeCancelarNota(string $status): bool
    {
        return $status === 'AUTORIZADA';
    }

    /** Mês 'AAAA-MM' da exportação para o contador. @return array{de:string,ate:string} */
    public static function validarMes(string $mes): array
    {
        if (!preg_match('/^(\d{4})-(\d{2})$/', $mes, $m) || (int) $m[2] < 1 || (int) $m[2] > 12 || (int) $m[1] < 2000) {
            throw new ErroValorInvalido('mês inválido: use AAAA-MM');
        }
        $ultimo = (new \DateTimeImmutable("{$mes}-01", new \DateTimeZone('UTC')))->format('t');
        return ['de' => "{$mes}-01", 'ate' => "{$mes}-{$ultimo}"];
    }

    // ---------------------------------------------------------------- período e CSV (relatorios.ts)

    /** Confere o período e devolve quantos dias ele tem. */
    public static function validarPeriodo(string $de, string $ate): int
    {
        Util::somarDias($de, 0); // valida as datas (inexistente → ErroValorInvalido "data inválida: …")
        Util::somarDias($ate, 0);
        $dias = (int) round((strtotime("{$ate}T12:00:00Z") - strtotime("{$de}T12:00:00Z")) / 86400) + 1;
        if ($dias < 1) {
            throw new ErroValorInvalido('a data inicial deve ser igual ou anterior à data final');
        }
        if ($dias > self::MAXIMO_DIAS_RELATORIO) {
            throw new ErroValorInvalido('o período pode ter no máximo ' . self::MAXIMO_DIAS_RELATORIO . " dias (pedido: {$dias})");
        }
        return $dias;
    }

    /** 123456 → "1234,56". */
    public static function centavosParaCsv(int $c): string
    {
        $abs = abs($c);
        return ($c < 0 ? '-' : '') . intdiv($abs, 100) . ',' . str_pad((string) ($abs % 100), 2, '0', STR_PAD_LEFT);
    }

    /** CSV para o Excel brasileiro: UTF-8 com BOM, ";" e CRLF. Célula ['numero' => '...'] não recebe a proteção contra fórmula. */
    public static function gerarCsv(array $linhas): string
    {
        $saida = "\u{FEFF}";
        foreach ($linhas as $l) {
            $celulas = [];
            foreach ($l as $c) {
                $ehNumero = is_array($c);
                $t = $ehNumero ? (string) $c['numero'] : (string) $c;
                if (!$ehNumero && preg_match('/^[=+\-@\t\r]/', $t)) {
                    $t = "'" . $t;
                }
                $celulas[] = preg_match('/[";\r\n]/', $t) ? '"' . str_replace('"', '""', $t) . '"' : $t;
            }
            $saida .= implode(';', $celulas) . "\r\n";
        }
        return $saida;
    }
}
