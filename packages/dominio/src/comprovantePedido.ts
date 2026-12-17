import { formatarReais } from './dinheiro.ts';
import type { ItemPedidoPublico, PedidoPublico } from './pedidoOnline.ts';
import { descreverQuantidade } from './unidades.ts';

/**
 * Comprovante do pedido do site, SEM VALOR FISCAL (decisão do Rafael em 17/12/2026, doc 33): enquanto a NFC-e real
 * não é ligada (certificado A1 + credenciamento na SEFAZ-SP, doc 34), o site e o sistema entregam este comprovante.
 * Quando a nota real existir, ela substitui este papel; o comprovante continua útil como conferência.
 */
export const AVISO_SEM_VALOR_FISCAL = 'COMPROVANTE SEM VALOR FISCAL';

/** O mínimo do pedido que o comprovante usa (serve o pedido público do site e o do painel). */
export type PedidoParaComprovante = Pick<PedidoPublico, 'numero' | 'criadoEm' | 'cliente' | 'entrega' | 'pagamento' | 'subtotalCentavos' | 'descontoCentavos' | 'cupom' | 'totalCentavos' | 'temItemPorPeso'> & {
  itens: readonly Pick<ItemPedidoPublico, 'nome' | 'unidade' | 'quantidadeMilesimos' | 'precoUnitarioCentavos' | 'totalCentavos'>[];
};

const FORMA: Record<PedidoPublico['pagamento'], string> = { PIX: 'Pix', CARTAO: 'Cartão de crédito' };

function dataHoraBR(iso: string): string {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));
}

export function linhasComprovantePedido(p: PedidoParaComprovante, empresa: string): string[] {
  const l: string[] = [AVISO_SEM_VALOR_FISCAL, '', empresa, `Pedido do site nº ${p.numero}`, dataHoraBR(p.criadoEm), `Cliente: ${p.cliente.nome}`, ''];
  for (const i of p.itens) {
    l.push(i.nome, `  ${descreverQuantidade(i.unidade, i.quantidadeMilesimos)} × ${formatarReais(i.precoUnitarioCentavos)} = ${formatarReais(i.totalCentavos)}`);
  }
  l.push('', `Produtos: ${formatarReais(p.subtotalCentavos)}`);
  if ((p.descontoCentavos ?? 0) > 0) l.push(`Desconto${p.cupom ? ` (${p.cupom})` : ''}: − ${formatarReais(p.descontoCentavos ?? 0)}`);
  l.push(p.entrega.tipo === 'ENTREGA' ? `Entrega: ${formatarReais(p.entrega.taxaCentavos)}` : 'Retirada na loja');
  l.push(`TOTAL: ${formatarReais(p.totalCentavos)}`, `Pagamento: ${FORMA[p.pagamento]}`);
  if (p.entrega.tipo === 'ENTREGA' && p.entrega.endereco) l.push(`Entrega em: ${p.entrega.endereco}`);
  if (p.temItemPorPeso) l.push('Itens por quilo: diferença da pesagem acertada com a loja.');
  l.push('', AVISO_SEM_VALOR_FISCAL);
  return l;
}

const escapar = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Página pronta para imprimir (bobina de 80 mm ou A4). */
export function htmlComprovantePedido(p: PedidoParaComprovante, empresa: string): string {
  const corpo = linhasComprovantePedido(p, empresa)
    .map((t) => (t === AVISO_SEM_VALOR_FISCAL || t.startsWith('TOTAL') ? `<strong>${escapar(t)}</strong>` : escapar(t)))
    .join('\n');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Pedido ${p.numero} - ${escapar(empresa)}</title>
<style>body{font:14px/1.45 ui-monospace,Consolas,monospace;margin:16px;max-width:72ch}pre{white-space:pre-wrap;margin:0}
@media print{body{margin:0}@page{margin:6mm}}</style></head><body><pre>${corpo}</pre></body></html>`;
}
