import qrcode from 'qrcode-generator';

/**
 * Matriz do QR Code (true = módulo escuro), mesma lógica de apps/loja/src/logica/qr.ts (cópia de poucas linhas para
 * não criar dependência entre os apps). Correção de erro M (15%), como no QR da NFC-e.
 */
export function matrizQr(texto: string): boolean[][] {
  const qr = qrcode(0, 'M');
  qr.addData(texto, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, l) => Array.from({ length: n }, (_, c) => qr.isDark(l, c)));
}

/** Caminho SVG (um quadradinho por módulo escuro). */
export function caminhoQr(m: boolean[][]): string {
  return m.flatMap((linha, y) => linha.map((escuro, x) => (escuro ? `M${x} ${y}h1v1h-1z` : ''))).join('');
}
