/**
 * Porta da impressora na impressão DIRETA (Web Serial): i9 no cabo serial ou no USB como porta COM virtual.
 * Abre, manda os bytes e fecha a cada impressão (a porta não fica presa entre uma venda e outra).
 * A balança também usa Web Serial: a porta dela fica ABERTA o tempo todo, então nunca é escolhida aqui.
 */
import { descreverPorta, serial, type InfoPorta, type PortaSerial } from '../balanca/webSerial.ts';
import type { ConfigImpressora } from './config.ts';

export class ErroImpressora extends Error {}

/** Abre a janela do navegador para escolher a porta da impressora. PRECISA vir de um clique. */
export async function escolherPortaImpressora(): Promise<InfoPorta | null> {
  const s = serial();
  if (!s) throw new ErroImpressora('Este navegador não acessa portas seriais. Use Chrome ou Edge no computador.');
  try {
    return (await s.requestPort()).getInfo();
  } catch (e) {
    if (e instanceof DOMException && e.name === 'NotFoundError') return null;
    throw e;
  }
}

/** Escolhe entre as portas autorizadas a que é da impressora (pura; testada em porta.test.ts). */
export function escolherEntre<P extends { getInfo(): InfoPorta; readable: unknown }>(portas: readonly P[], lembrada: ConfigImpressora['porta']): P | null {
  const livres = portas.filter((p) => !p.readable); // aberta = da balança
  if (lembrada?.usbVendorId !== undefined) {
    const iguais = livres.filter((p) => {
      const i = p.getInfo();
      return i.usbVendorId === lembrada.usbVendorId && i.usbProductId === lembrada.usbProductId;
    });
    if (iguais.length >= 1) return iguais[0]!;
    return null;
  }
  return livres.length === 1 ? livres[0]! : null;
}

let fila: Promise<unknown> = Promise.resolve();

/** Manda os bytes para a impressora (uma impressão por vez). Lança ErroImpressora com a explicação. */
export function enviarBytes(c: ConfigImpressora, bytes: Uint8Array): Promise<void> {
  const tarefa = fila.then(() => enviarAgora(c, bytes));
  fila = tarefa.catch(() => {});
  return tarefa;
}

async function enviarAgora(c: ConfigImpressora, bytes: Uint8Array): Promise<void> {
  const s = serial();
  if (!s) throw new ErroImpressora('Este navegador não acessa portas seriais. Use Chrome ou Edge, ou a impressão pelo Windows.');
  const porta: PortaSerial | null = escolherEntre(await s.getPorts(), c.porta);
  if (!porta) {
    throw new ErroImpressora(
      c.porta ? `A impressora (${descreverPorta(c.porta)}) não foi encontrada: confira o cabo e se ela está ligada.` : 'Escolha a porta da impressora na configuração.',
    );
  }
  try {
    await porta.open({ baudRate: c.baudRate, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    throw new ErroImpressora(/already open|InvalidState/i.test(m) ? 'A porta da impressora está em uso por outro programa.' : `Não abriu a porta da impressora: ${m}`);
  }
  try {
    if (!porta.writable) throw new ErroImpressora('A porta da impressora não aceita escrita.');
    const w = porta.writable.getWriter();
    try {
      // Em pedaços: adaptadores USB-serial baratos perdem bytes com escrita muito grande de uma vez.
      for (let i = 0; i < bytes.length; i += 512) await w.write(bytes.slice(i, i + 512));
    } finally {
      w.releaseLock();
    }
  } catch (e) {
    if (e instanceof ErroImpressora) throw e;
    throw new ErroImpressora(`A impressão falhou no meio: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    await porta.close().catch(() => {});
  }
}
