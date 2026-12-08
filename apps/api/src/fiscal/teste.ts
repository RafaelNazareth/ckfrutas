import { dataLocal, formatarReais, montarChaveAcesso, type PedidoNota } from '@frutas/dominio';
import type { ContextoEmissao, EmissorFiscal, ResultadoCancelamento, ResultadoEmissao } from './emissor.ts';

/**
 * Emissor de TESTE (padrão enquanto o contador não responde; doc 31). Nada vai à SEFAZ:
 * - "autoriza" na hora com uma chave de 44 dígitos FICTÍCIA (CNPJ zerado se a loja ainda não tem CNPJ cadastrado;
 *   dígito verificador correto, mas nenhuma SEFAZ conhece essa chave);
 * - o QR Code é um TEXTO de aviso (não é a URL da SEFAZ): lido pela câmera, diz "SEM VALOR FISCAL";
 * - o XML é um resumo legível marcado SEM VALOR FISCAL (não segue o leiaute da NF-e e não tem assinatura).
 * Estado em memória: reiniciar a API "esquece" as emissões (a consulta devolve null e a nota é emitida de novo).
 *
 * `proximaFalha` existe para os testes (e para demonstrar a tela): a próxima emissão volta REJEITADA ou sem resposta.
 */
export class EmissorTeste implements EmissorFiscal {
  readonly nome = 'teste';
  readonly simulado = true;
  proximaFalha: 'REJEITAR' | 'SEM_RESPOSTA' | null = null;
  private readonly emitidas = new Map<string, ResultadoEmissao>();

  async emitir(pedido: PedidoNota, ctx: ContextoEmissao): Promise<ResultadoEmissao> {
    const falha = this.proximaFalha;
    this.proximaFalha = null;
    if (falha === 'SEM_RESPOSTA') throw new Error('emissor de teste: sem resposta (falha simulada)');
    if (falha === 'REJEITAR') {
      return { status: 'REJEITADA', codigo: '999', mensagem: 'Rejeição simulada pelo emissor de teste (nenhuma SEFAZ foi consultada)' };
    }
    const anoMes = dataLocal(ctx.emitidaEm).slice(2, 7).replace('-', '');
    const chave = montarChaveAcesso({
      uf: '35',
      anoMes,
      cnpj: ctx.emitente.cnpj ?? '0'.repeat(14),
      modelo: '65',
      serie: ctx.serie,
      numero: ctx.numero,
      tipoEmissao: 1,
      codigoNumerico: codigoNumerico(ctx.referencia),
    });
    const total = formatarReais(pedido.totalCentavos).replace(/\s/g, ' ');
    const avisoPendencias = pedido.pendencias.length
      ? `Atenção: ${pedido.pendencias.length} item(ns) sem dados fiscais completos (numa nota de verdade seria recusada).`
      : null;
    const r: ResultadoEmissao = {
      status: 'AUTORIZADA',
      chave,
      protocolo: `TESTE-${ctx.numero}`,
      xml: xmlSimulado(pedido, ctx, chave),
      qrCode: `CK FRUTAS - NFC-E DE TESTE - SEM VALOR FISCAL - NOTA ${ctx.numero} SERIE ${ctx.serie} - ${total} - CHAVE ${chave}`,
      urlConsulta: null,
      autorizadaEm: new Date(),
      mensagem: ['Nota de TESTE: sem valor fiscal, nada foi enviado à SEFAZ.', avisoPendencias].filter(Boolean).join(' '),
    };
    this.emitidas.set(ctx.referencia, r);
    return r;
  }

  async consultar(referencia: string): Promise<ResultadoEmissao | null> {
    return this.emitidas.get(referencia) ?? null;
  }

  async cancelar(d: { referencia: string; chave: string; justificativa: string }): Promise<ResultadoCancelamento> {
    return {
      ok: true,
      protocolo: `TESTE-CANC-${d.chave.slice(-9)}`,
      xml: `<?xml version="1.0" encoding="UTF-8"?>\n<!-- SEM VALOR FISCAL: cancelamento simulado pelo emissor de teste -->\n<cancelamentoSimulado chave="${d.chave}">\n  <justificativa>${xmlTexto(d.justificativa)}</justificativa>\n</cancelamentoSimulado>\n`,
    };
  }
}

/** cNF de 8 dígitos tirado da referência (uuid): estável para a mesma nota. */
function codigoNumerico(referencia: string): string {
  const hex = referencia.replace(/[^0-9a-f]/gi, '').slice(-8) || '0';
  return String(parseInt(hex, 16) % 100_000_000).padStart(8, '0');
}

function xmlTexto(t: string): string {
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const reais = (c: number) => (c / 100).toFixed(2);

function xmlSimulado(p: PedidoNota, ctx: ContextoEmissao, chave: string): string {
  const itens = p.itens
    .map(
      (i) =>
        `    <item n="${i.numero}" codigo="${xmlTexto(i.codigo)}" ncm="${i.ncm ?? ''}" cfop="${i.cfop ?? ''}" csosnCst="${i.situacaoTributaria ?? ''}" origem="${i.origem ?? ''}">` +
        `${xmlTexto(i.descricao)} | ${i.quantidadeComercial} ${xmlTexto(i.unidadeComercial)} x ${reais(i.valorUnitarioCentavos)} = ${reais(i.valorBrutoCentavos)} (desc. ${reais(i.descontoCentavos)})</item>`,
    )
    .join('\n');
  const pags = p.pagamentos.map((g) => `    <pagamento tPag="${g.tPag}" valor="${reais(g.valorCentavos)}"/>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- SEM VALOR FISCAL: NFC-e SIMULADA pelo emissor de teste do sistema CK Frutas. Não segue o leiaute da SEFAZ. -->
<nfceSimulada aviso="SEM VALOR FISCAL" chave="${chave}" modelo="65" serie="${ctx.serie}" numero="${ctx.numero}" emitidaEm="${ctx.emitidaEm.toISOString()}">
  <emitente cnpj="${ctx.emitente.cnpj ?? ''}" ie="${ctx.emitente.inscricaoEstadual ?? ''}" crt="${ctx.emitente.crt ?? ''}">${xmlTexto(ctx.emitente.razaoSocial ?? '')}</emitente>
  <consumidor tipo="${p.consumidor?.tipo ?? ''}">${p.consumidor?.numero ?? ''}</consumidor>
  <itens>
${itens}
  </itens>
  <totais produtos="${reais(p.totalProdutosCentavos)}" desconto="${reais(p.descontoCentavos)}" total="${reais(p.totalCentavos)}" troco="${reais(p.trocoCentavos)}"/>
  <pagamentos>
${pags}
  </pagamentos>
</nfceSimulada>
`;
}
