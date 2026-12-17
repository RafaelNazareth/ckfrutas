<?php
declare(strict_types=1);

namespace Frutas\Fiscal;

use Frutas\Dominio\Fiscal;
use Frutas\Nucleo\Util;

/**
 * Emissor de TESTE (apps/api/src/fiscal/teste.ts). Nada vai à SEFAZ:
 * - "autoriza" na hora com uma chave de 44 dígitos FICTÍCIA (CNPJ zerado se a loja ainda não tem CNPJ);
 * - o QR Code é um TEXTO de aviso "SEM VALOR FISCAL" (não é a URL da SEFAZ);
 * - o XML é um resumo legível marcado SEM VALOR FISCAL (não segue o leiaute da NF-e e não tem assinatura).
 * No PHP não há estado entre requisições: consultar() devolve sempre null (como a API em Node depois de reiniciar),
 * e a nota PENDENTE é emitida de novo com o mesmo número. Não há `proximaFalha` (era só para os testes em TS).
 */
final class EmissorTeste implements EmissorFiscal
{
    public function nome(): string
    {
        return 'teste';
    }

    public function simulado(): bool
    {
        return true;
    }

    public function emitir(array $pedido, array $ctx): array
    {
        /** @var \DateTimeImmutable $emitidaEm */
        $emitidaEm = $ctx['emitidaEm'];
        $anoMes = str_replace('-', '', substr(Util::dataLocal($emitidaEm), 2, 5));
        $chave = Fiscal::montarChaveAcesso([
            'uf' => '35',
            'anoMes' => $anoMes,
            'cnpj' => $ctx['emitente']['cnpj'] ?? str_repeat('0', 14),
            'modelo' => '65',
            'serie' => $ctx['serie'],
            'numero' => $ctx['numero'],
            'tipoEmissao' => 1,
            'codigoNumerico' => self::codigoNumerico($ctx['referencia']),
        ]);
        $total = Util::formatarReais($pedido['totalCentavos']);
        $nPend = count($pedido['pendencias']);
        $aviso = $nPend > 0 ? "Atenção: {$nPend} item(ns) sem dados fiscais completos (numa nota de verdade seria recusada)." : null;
        return [
            'status' => 'AUTORIZADA',
            'chave' => $chave,
            'protocolo' => 'TESTE-' . $ctx['numero'],
            'xml' => self::xmlSimulado($pedido, $ctx, $chave),
            'qrCode' => "CK FRUTAS - NFC-E DE TESTE - SEM VALOR FISCAL - NOTA {$ctx['numero']} SERIE {$ctx['serie']} - {$total} - CHAVE {$chave}",
            'urlConsulta' => null,
            'autorizadaEm' => Util::agora(),
            'mensagem' => implode(' ', array_filter(['Nota de TESTE: sem valor fiscal, nada foi enviado à SEFAZ.', $aviso])),
        ];
    }

    public function consultar(string $referencia): ?array
    {
        return null;
    }

    public function cancelar(array $dados): array
    {
        $chave = $dados['chave'];
        return [
            'ok' => true,
            'protocolo' => 'TESTE-CANC-' . substr($chave, -9),
            'xml' => "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!-- SEM VALOR FISCAL: cancelamento simulado pelo emissor de teste -->\n"
                . "<cancelamentoSimulado chave=\"{$chave}\">\n  <justificativa>" . self::xmlTexto($dados['justificativa']) . "</justificativa>\n</cancelamentoSimulado>\n",
        ];
    }

    /** cNF de 8 dígitos tirado da referência (uuid): estável para a mesma nota. */
    private static function codigoNumerico(string $referencia): string
    {
        $hex = substr((string) preg_replace('/[^0-9a-f]/i', '', $referencia), -8) ?: '0';
        return str_pad((string) (hexdec($hex) % 100000000), 8, '0', STR_PAD_LEFT);
    }

    private static function xmlTexto(string $t): string
    {
        return str_replace(['&', '<', '>', '"'], ['&amp;', '&lt;', '&gt;', '&quot;'], $t);
    }

    private static function reais(int $c): string
    {
        $abs = abs($c);
        return ($c < 0 ? '-' : '') . intdiv($abs, 100) . '.' . str_pad((string) ($abs % 100), 2, '0', STR_PAD_LEFT);
    }

    private static function xmlSimulado(array $p, array $ctx, string $chave): string
    {
        $x = static fn (string $t): string => self::xmlTexto($t);
        $r = static fn (int $c): string => self::reais($c);
        $itens = [];
        foreach ($p['itens'] as $i) {
            $itens[] = "    <item n=\"{$i['numero']}\" codigo=\"" . $x($i['codigo']) . '" ncm="' . ($i['ncm'] ?? '') . '" cfop="' . ($i['cfop'] ?? '')
                . '" csosnCst="' . ($i['situacaoTributaria'] ?? '') . '" origem="' . ($i['origem'] ?? '') . '">'
                . $x($i['descricao']) . " | {$i['quantidadeComercial']} " . $x($i['unidadeComercial']) . ' x ' . $r($i['valorUnitarioCentavos'])
                . ' = ' . $r($i['valorBrutoCentavos']) . ' (desc. ' . $r($i['descontoCentavos']) . ')</item>';
        }
        $pags = [];
        foreach ($p['pagamentos'] as $g) {
            $pags[] = "    <pagamento tPag=\"{$g['tPag']}\" valor=\"" . $r($g['valorCentavos']) . '"/>';
        }
        $e = $ctx['emitente'];
        $em = Util::iso($ctx['emitidaEm']);
        $cons = $p['consumidor'];
        return "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
            . "<!-- SEM VALOR FISCAL: NFC-e SIMULADA pelo emissor de teste do sistema CK Frutas. Não segue o leiaute da SEFAZ. -->\n"
            . "<nfceSimulada aviso=\"SEM VALOR FISCAL\" chave=\"{$chave}\" modelo=\"65\" serie=\"{$ctx['serie']}\" numero=\"{$ctx['numero']}\" emitidaEm=\"{$em}\">\n"
            . '  <emitente cnpj="' . ($e['cnpj'] ?? '') . '" ie="' . ($e['inscricaoEstadual'] ?? '') . '" crt="' . ($e['crt'] ?? '') . '">' . $x($e['razaoSocial'] ?? '') . "</emitente>\n"
            . '  <consumidor tipo="' . ($cons['tipo'] ?? '') . '">' . ($cons['numero'] ?? '') . "</consumidor>\n"
            . "  <itens>\n" . implode("\n", $itens) . "\n  </itens>\n"
            . '  <totais produtos="' . $r($p['totalProdutosCentavos']) . '" desconto="' . $r($p['descontoCentavos']) . '" total="' . $r($p['totalCentavos'])
            . '" troco="' . $r($p['trocoCentavos']) . "\"/>\n"
            . "  <pagamentos>\n" . implode("\n", $pags) . "\n  </pagamentos>\n"
            . "</nfceSimulada>\n";
    }
}
