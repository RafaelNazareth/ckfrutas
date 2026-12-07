/**
 * Prepara a foto no navegador antes de enviar: corrige a orientação (EXIF do celular), recorta o quadrado
 * central, reduz para 1000×1000 e exporta WebP 0,85 (JPEG se o navegador não gerar WebP).
 * O cálculo do recorte é puro e testado em foto.ts.
 */
import { LADO_FOTO, problemaNoArquivo, QUALIDADE_FOTO, recorteQuadrado, TAMANHO_MAX_FOTO } from './foto.ts';

export interface FotoPreparada {
  blob: Blob;
  /** URL local (blob:) para a prévia. Quem recebe chama URL.revokeObjectURL quando não precisar mais. */
  previa: string;
  pequena: boolean;
}

export class ErroFoto extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroFoto';
  }
}

type Fonte = { imagem: CanvasImageSource; largura: number; altura: number; liberar: () => void };

async function abrir(arquivo: Blob): Promise<Fonte> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(arquivo, { imageOrientation: 'from-image' });
      return { imagem: bmp, largura: bmp.width, altura: bmp.height, liberar: () => bmp.close() };
    } catch {
      /* navegador sem suporte à opção ou ao formato: tenta pelo <img> (que também respeita o EXIF) */
    }
  }
  const url = URL.createObjectURL(arquivo);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { imagem: img, largura: img.naturalWidth, altura: img.naturalHeight, liberar: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw new ErroFoto('Não deu para abrir essa imagem. Use uma foto JPG ou PNG (no iPhone, a câmera já envia em JPG).');
  }
}

function exportar(canvas: HTMLCanvasElement, tipo: string, qualidade: number): Promise<Blob | null> {
  return new Promise((resolver) => canvas.toBlob(resolver, tipo, qualidade));
}

export async function prepararFoto(arquivo: File): Promise<FotoPreparada> {
  const problema = problemaNoArquivo(arquivo);
  if (problema) throw new ErroFoto(problema);

  const fonte = await abrir(arquivo);
  try {
    const r = recorteQuadrado(fonte.largura, fonte.altura, LADO_FOTO);
    const canvas = document.createElement('canvas');
    canvas.width = r.saida;
    canvas.height = r.saida;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new ErroFoto('Este navegador não consegue preparar a foto. Tente pelo Chrome.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(fonte.imagem, r.x, r.y, r.lado, r.lado, 0, 0, r.saida, r.saida);

    // Navegador sem WebP devolve PNG no lugar: nesse caso usa JPEG (bem menor).
    let blob = await exportar(canvas, 'image/webp', QUALIDADE_FOTO);
    if (!blob || blob.type !== 'image/webp') blob = await exportar(canvas, 'image/jpeg', QUALIDADE_FOTO);
    // Foto com muito detalhe: uma segunda tentativa mais comprimida antes de desistir.
    if (blob && blob.size > TAMANHO_MAX_FOTO) blob = await exportar(canvas, blob.type, 0.7);
    if (!blob) throw new ErroFoto('Não deu para preparar a foto. Tente outra.');
    if (blob.size > TAMANHO_MAX_FOTO) throw new ErroFoto('A foto ficou maior que 2 MB. Tente outra foto.');
    return { blob, previa: URL.createObjectURL(blob), pequena: r.pequena };
  } finally {
    fonte.liberar();
  }
}
