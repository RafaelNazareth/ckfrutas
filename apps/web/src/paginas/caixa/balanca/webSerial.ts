/**
 * Porta serial pelo navegador (Web Serial API: Chrome/Edge de COMPUTADOR, página em https ou localhost).
 * Celular, Safari e Firefox não têm: lá a balança simplesmente não aparece e o peso é digitado.
 *  - 1ª vez: o usuário escolhe a porta numa janela do navegador (`requestPort`, só com clique/tecla do usuário).
 *  - Depois: `getPorts()` devolve as portas já autorizadas, então o caixa reconecta sozinho ao abrir.
 * Referências: MDN "Web Serial API"; developer.chrome.com/docs/capabilities/serial.
 */
import { ErroAbrirBalanca, type Transporte } from './motor.ts';
import type { ConfigBalanca } from './config.ts';

// Tipos mínimos (o TypeScript ainda não traz Web Serial no lib.dom).
export interface InfoPorta {
  usbVendorId?: number;
  usbProductId?: number;
}
export interface PortaSerial extends EventTarget {
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
  open(o: { baudRate: number; dataBits?: number; stopBits?: number; parity?: string; bufferSize?: number; flowControl?: string }): Promise<void>;
  close(): Promise<void>;
  getInfo(): InfoPorta;
}
interface Serial extends EventTarget {
  requestPort(o?: { filters?: InfoPorta[] }): Promise<PortaSerial>;
  getPorts(): Promise<PortaSerial[]>;
}

/** Web Serial do navegador (balança e impressora usam a mesma). */
export function serial(): Serial | null {
  if (typeof navigator === 'undefined') return null;
  return (navigator as Navigator & { serial?: Serial }).serial ?? null;
}

export function temWebSerial(): boolean {
  return serial() !== null;
}

export function descreverPorta(info: InfoPorta | null | undefined): string {
  if (!info || info.usbVendorId === undefined) return 'Porta serial';
  const h = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');
  return `USB ${h(info.usbVendorId)}:${h(info.usbProductId ?? 0)}`;
}

/** Abre a janela do navegador para escolher a porta. PRECISA vir de um clique. Devolve null se o usuário desistir. */
export async function escolherPorta(): Promise<InfoPorta | null> {
  const s = serial();
  if (!s) throw new ErroAbrirBalanca('Este navegador não acessa portas seriais. Use Chrome ou Edge no computador.', false);
  try {
    const p = await s.requestPort();
    return p.getInfo();
  } catch (e) {
    if (e instanceof DOMException && e.name === 'NotFoundError') return null; // fechou a janela sem escolher
    throw e;
  }
}

/** Porta já autorizada que combina com a lembrada (ou a única autorizada). */
async function portaLembrada(c: ConfigBalanca): Promise<PortaSerial> {
  const s = serial();
  if (!s) throw new ErroAbrirBalanca('Este navegador não acessa portas seriais. Use Chrome ou Edge no computador.', false);
  const portas = await s.getPorts();
  if (portas.length === 0) throw new ErroAbrirBalanca('Nenhuma porta autorizada neste computador. Toque em "Escolher porta".', false);
  const alvo = c.porta;
  const igual = alvo?.usbVendorId !== undefined
    ? portas.find((p) => {
        const i = p.getInfo();
        return i.usbVendorId === alvo.usbVendorId && i.usbProductId === alvo.usbProductId;
      })
    : undefined;
  if (igual) return igual;
  if (portas.length === 1) return portas[0]!;
  // Várias portas e nenhuma igual: pode ser a balança fora da tomada/USB. Tenta de novo depois.
  throw new ErroAbrirBalanca('A porta da balança não foi encontrada (cabo USB solto?)', true);
}

/** Abre a porta lembrada com a configuração e devolve o transporte para o motor. */
export async function abrirPortaSerial(c: ConfigBalanca): Promise<Transporte> {
  const porta = await portaLembrada(c);
  try {
    await porta.open({ baudRate: c.baudRate, dataBits: c.dataBits, stopBits: c.stopBits, parity: c.parity, bufferSize: 1024, flowControl: 'none' });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    // "already open" = outra aba/programa está usando a porta.
    throw new ErroAbrirBalanca(/already open|InvalidState/i.test(m) ? 'A porta já está em uso (outra aba do caixa ou outro programa)' : `Não abriu a porta: ${m}`, true);
  }
  let leitor: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let fechando = false;
  return {
    descricao: descreverPorta(porta.getInfo()),
    escrever: async (bytes) => {
      if (!porta.writable) throw new Error('porta sem escrita');
      const w = porta.writable.getWriter();
      try {
        await w.write(bytes);
      } finally {
        w.releaseLock();
      }
    },
    ler: async (aoReceber) => {
      // Erros "não fatais" (paridade, framing, buffer cheio) fecham o stream; enquanto `readable` existir, reabre.
      while (porta.readable && !fechando) {
        leitor = porta.readable.getReader();
        try {
          for (;;) {
            const { value, done } = await leitor.read();
            if (done) break;
            if (value?.length) aoReceber(value);
          }
        } catch (e) {
          if (fechando) break;
          const nome = e instanceof DOMException ? e.name : '';
          if (nome === 'NetworkError' || nome === 'NotFoundError') throw new Error('o cabo/USB da balança foi desligado');
          // BreakError, FramingError, ParityError, BufferOverrunError: segue lendo (mostra no Testar leitura como lixo).
        } finally {
          leitor.releaseLock();
          leitor = null;
        }
      }
      if (!fechando) throw new Error('a porta deixou de responder');
    },
    fechar: async () => {
      fechando = true;
      try {
        await leitor?.cancel();
      } catch {
        /* já fechado */
      }
      try {
        await porta.close();
      } catch {
        /* já fechado */
      }
    },
  };
}

/** Avisa quando um aparelho serial USB é ligado/desligado (para religar na hora, sem esperar a próxima tentativa). */
export function aoMudarPortas(fn: () => void): () => void {
  const s = serial();
  if (!s) return () => {};
  s.addEventListener('connect', fn);
  return () => s.removeEventListener('connect', fn);
}
