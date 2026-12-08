import type { PedidoNota } from '@frutas/dominio';
import type { ContextoEmissao, EmissorFiscal, ResultadoCancelamento, ResultadoEmissao } from './emissor.ts';

/**
 * ESQUELETO (não usado, não registrado em `emissorPorNome`) de um emissor por API de provedor. Doc 31 §Provedor.
 *
 * Por que provedor e não falar direto com a SEFAZ: o provedor assina o XML com o A1, gera o QR com o CSC, cuida da
 * contingência offline e guarda os XMLs por 5 anos. Nós só mandamos JSON e lemos o resultado.
 *
 * O que muda em cada provedor (confirmar na documentação oficial na hora de implementar; NÃO está testado):
 *
 *  Focus NFe (focusnfe.com.br) — autenticação HTTP Basic com o token como usuário.
 *    emitir:    POST   {base}/v2/nfce?ref={referencia}        corpo JSON da nota (itens, pagamentos, consumidor)
 *    consultar: GET    {base}/v2/nfce/{referencia}             status: autorizado | erro_autorizacao | cancelado | processando_autorizacao
 *    cancelar:  DELETE {base}/v2/nfce/{referencia}             corpo { justificativa }
 *    base: https://homologacao.focusnfe.com.br (homologação) | https://api.focusnfe.com.br (produção)
 *
 *  PlugNotas (plugnotas.com.br) — cabeçalho x-api-key.
 *    emitir:    POST {base}/nfce            (lista de notas; devolve id do documento)
 *    consultar: GET  {base}/nfce/{id}/resumo
 *    cancelar:  POST {base}/nfce/{id}/cancelamento   corpo { justificativa }
 *
 *  NFE.io (nfe.io) — cabeçalho Authorization com a chave da API; NFC-e pela API de "consumer invoices".
 *    emitir:    POST {base}/v2/companies/{empresa}/consumerinvoices
 *    consultar: GET  {base}/v2/companies/{empresa}/consumerinvoices/{id}
 *    cancelar:  DELETE {base}/v2/companies/{empresa}/consumerinvoices/{id}
 *
 * Regras que valem para qualquer um:
 *  - credenciais SÓ de variáveis de ambiente (FISCAL_PROVEDOR_TOKEN, …); nunca do banco nem do navegador;
 *  - a `referencia` (id da nota no nosso banco) é a chave de idempotência: reenviar não duplica a nota;
 *  - timeout/erro de rede → devolver { status: 'PENDENTE' } (a API grava PENDENTE e consulta antes de reenviar);
 *  - rejeição da SEFAZ → { status: 'REJEITADA', codigo, mensagem } com o código e o texto da SEFAZ;
 *  - contingência offline (tpEmis 9) → { status: 'CONTINGENCIA', ... } (o provedor transmite depois);
 *  - valores: o pedido vem em centavos/milésimos (dominio/fiscal.ts); converter para reais com 2 casas e
 *    quantidade com até 4 casas SÓ aqui, na borda.
 *  - o CSC vai no cadastro da empresa no provedor (ou em FISCAL_CSC, se o provedor pedir a cada nota).
 */
export class EmissorProvedorApi implements EmissorFiscal {
  readonly simulado = false;

  constructor(
    readonly nome: string,
    private readonly opcoes: { baseUrl: string; token: string },
  ) {
    if (!opcoes.token) throw new Error(`FISCAL_PROVEDOR_TOKEN não definido para o emissor "${nome}"`);
  }

  async emitir(_pedido: PedidoNota, _ctx: ContextoEmissao): Promise<ResultadoEmissao> {
    // 1. converter `_pedido` para o JSON do provedor (ver comentário acima);
    // 2. fetch(`${this.opcoes.baseUrl}/...?ref=${_ctx.referencia}`, { method: 'POST', headers, body, signal: AbortSignal.timeout(20_000) });
    // 3. mapear a resposta para ResultadoEmissao (autorizada / rejeitada / processando → PENDENTE).
    throw new Error(`emissor "${this.nome}" ainda não implementado (esqueleto em src/fiscal/provedorApi.ts)`);
  }

  async consultar(_referencia: string): Promise<ResultadoEmissao | null> {
    throw new Error(`emissor "${this.nome}" ainda não implementado`);
  }

  async cancelar(_d: { referencia: string; chave: string; justificativa: string }): Promise<ResultadoCancelamento> {
    throw new Error(`emissor "${this.nome}" ainda não implementado`);
  }
}
