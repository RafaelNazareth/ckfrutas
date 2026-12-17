<?php
declare(strict_types=1);

namespace Frutas\Fiscal;

/**
 * Emissor de NFC-e TROCÁVEL (mesmo contrato de apps/api/src/fiscal/emissor.ts). Escolhido pela configuração
 * 'fiscalEmissor' (padrão: 'teste') na fábrica Emissores::porNome(). Hoje só existe o de TESTE (EmissorTeste):
 * nota simulada, "SEM VALOR FISCAL", nada vai à SEFAZ.
 *
 * PONTO DE TROCA (emissor DIRETO na SEFAZ-SP, ainda NÃO implementado):
 *   1. criar src/Fiscal/EmissorSefaz.php implementando esta interface com a biblioteca NFePHP (nfephp-org/sped-nfe):
 *      emitir() monta o XML 4.00 (Make), assina com o A1 (Certificate::readPfx com o arquivo/senha de
 *      $config['fiscal']['certificadoArquivo'/'certificadoSenha']), envia (Tools::sefazEnviaLote, síncrono na NFC-e),
 *      gera o QR Code com o CSC ($config['fiscal']['csc'] + o cscId da configuração) e devolve AUTORIZADA/REJEITADA;
 *      consultar() usa Tools::sefazConsultaChave (a chave precisa ser gravada antes do envio, ou recalculada da referência);
 *      cancelar() usa Tools::sefazCancela (evento 110111) e devolve o XML do evento;
 *   2. acrescentar o `case 'sefaz'` em Emissores::porNome();
 *   3. na hospedagem: 'fiscalEmissor' => 'sefaz' e o bloco 'fiscal' do config.php (fora do public_html), preencher a
 *      Configuração fiscal (ADMIN) até o checklist ficar verde e trocar para HOMOLOGAÇÃO; só depois PRODUÇÃO.
 * Segredos (CSC, certificado e senha) só no config.php/arquivo: NUNCA no banco nem em resposta JSON.
 *
 * Resultados (arrays, no lugar dos tipos do TS):
 *  - emissão: ['status' => 'AUTORIZADA'|'CONTINGENCIA', 'chave', 'protocolo', 'xml', 'qrCode', 'urlConsulta',
 *              'autorizadaEm' (\DateTimeImmutable|null), 'mensagem']
 *             | ['status' => 'REJEITADA', 'codigo' => ?string, 'mensagem' => string]
 *             | ['status' => 'PENDENTE', 'mensagem' => string]  (recebeu mas não respondeu: consultar depois)
 *  - cancelamento: ['ok' => true, 'protocolo' => ?string, 'xml' => ?string] | ['ok' => false, 'mensagem' => string]
 * Falha de comunicação: lançar exceção (a rota deixa a nota PENDENTE; a venda nunca é afetada).
 */
interface EmissorFiscal
{
    /** Gravado em nota_fiscal.emissor. */
    public function nome(): string;

    /** true = nota simulada, sem valor fiscal (ambiente efetivo sempre TESTE). */
    public function simulado(): bool;

    /**
     * @param array $pedido PedidoNota (Dominio\Fiscal::montarPedidoNota)
     * @param array{referencia:string,ambiente:string,serie:int,numero:int,emitidaEm:\DateTimeImmutable,
     *              emitente:array{cnpj:?string,inscricaoEstadual:?string,razaoSocial:?string,crt:?int},cscId:?string} $ctx
     */
    public function emitir(array $pedido, array $ctx): array;

    /** Situação de uma emissão já tentada (null = o emissor não conhece essa referência). */
    public function consultar(string $referencia): ?array;

    /** @param array{referencia:string,chave:string,justificativa:string} $dados */
    public function cancelar(array $dados): array;
}
