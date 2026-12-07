import qrcode from 'qrcode-generator';

/**
 * Matriz do QR Code (true = módulo escuro) para desenhar em SVG, sem imagem nem servidor.
 * Com o gateway real, o texto é o "copia e cola" EMV da cobrança; na demonstração, um texto que
 * nenhum banco aceita como Pix (não começa com o cabeçalho EMV 000201), então é impossível pagar.
 * Correção de erro M (15%): padrão dos QR de Pix.
 */
export function matrizQr(texto: string): boolean[][] {
  const qr = qrcode(0, 'M');
  qr.addData(texto, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, l) => Array.from({ length: n }, (_, c) => qr.isDark(l, c)));
}

/** Texto do "Pix" de demonstração: legível ao escanear e recusado por qualquer banco (não é um BR Code). */
export function textoPixDemonstracao(numeroPedido: number, totalCentavos: number): string {
  const valor = (totalCentavos / 100).toFixed(2).replace('.', ',');
  return `CK FRUTAS - PIX DE DEMONSTRACAO - NAO PAGAR - PEDIDO ${numeroPedido} - R$ ${valor}`;
}
