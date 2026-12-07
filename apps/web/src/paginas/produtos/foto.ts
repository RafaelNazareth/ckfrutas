/**
 * Foto do produto (regras puras, sem navegador): recorte quadrado central, limites e mensagens.
 * A mesma foto vai para o caixa, as listas da retaguarda e o site (apps/loja), servida por GET /api/loja/fotos/:id.
 * O processamento com canvas fica em prepararFoto.ts.
 */
import { ErroApi, mensagemDeErro } from '../../api/cliente.ts';

/** Lado da foto enviada (px). Quadrada para caber igual no botão do caixa e no cartão do site. */
export const LADO_FOTO = 1000;
/** Qualidade do WebP/JPEG gerado no navegador. */
export const QUALIDADE_FOTO = 0.85;
/** Limite do servidor (POST /api/produtos/:id/foto). */
export const TAMANHO_MAX_FOTO = 2 * 1024 * 1024;
/** Abaixo disso a foto fica borrada nos cartões grandes: avisa, mas deixa usar. */
export const LADO_MINIMO_RECOMENDADO = 400;
/** Arquivo original (antes de reduzir): acima disso nem tenta abrir (celular sem memória). */
const ORIGINAL_MAX = 40 * 1024 * 1024;

export interface Recorte {
  /** Canto do quadrado na imagem original. */
  x: number;
  y: number;
  /** Lado do quadrado na imagem original. */
  lado: number;
  /** Lado da imagem gerada (nunca maior que o original: ampliar só borra). */
  saida: number;
  /** Foto pequena demais para ficar nítida. */
  pequena: boolean;
}

/** Maior quadrado central da imagem, reduzido para `ladoSaida`. */
export function recorteQuadrado(largura: number, altura: number, ladoSaida: number = LADO_FOTO): Recorte {
  if (!(largura > 0) || !(altura > 0) || !Number.isFinite(largura) || !Number.isFinite(altura)) {
    throw new RangeError(`dimensão de imagem inválida: ${largura}×${altura}`);
  }
  const lado = Math.floor(Math.min(largura, altura));
  return {
    x: Math.floor((largura - lado) / 2),
    y: Math.floor((altura - lado) / 2),
    lado,
    saida: Math.min(ladoSaida, lado),
    pequena: lado < LADO_MINIMO_RECOMENDADO,
  };
}

/** Confere o arquivo escolhido antes de abrir. null = pode seguir. */
export function problemaNoArquivo(arquivo: { type: string; size: number }): string | null {
  if (arquivo.size === 0) return 'O arquivo está vazio. Escolha outra foto.';
  // Alguns celulares não informam o tipo: deixa tentar abrir (se não for imagem, a leitura falha com mensagem clara).
  if (arquivo.type && !arquivo.type.startsWith('image/')) return 'Escolha uma foto (arquivo de imagem).';
  if (arquivo.size > ORIGINAL_MAX) return 'Foto grande demais para abrir aqui. Tire outra foto ou escolha uma menor.';
  return null;
}

/** Mensagem para a loja a partir do erro do envio (POST /api/produtos/:id/foto). */
export function mensagemErroFoto(e: unknown): string {
  if (e instanceof ErroApi) {
    if (e.status === 0) return 'Sem internet: a foto não foi enviada. Confira a conexão e tente de novo.';
    if (e.status === 413) return 'A foto passou de 2 MB mesmo depois de reduzida. Tente outra foto.';
    if (e.status === 415) return 'Esse formato de imagem não é aceito. Use uma foto JPG, PNG ou WebP.';
    if (e.status === 403) return 'Só a administração pode trocar a foto do produto.';
    if (e.status === 404) return 'O servidor ainda não recebe fotos (ou o produto não existe mais). Avise o suporte.';
  }
  return mensagemDeErro(e);
}
