/**
 * Balança SIMULADA: para demonstrar e testar o caixa sem a balança de verdade.
 * Fala o mesmo protocolo da Toledo Prix (pedido ENQ → STX + 5 dígitos + ETX), então o caminho inteiro
 * (bytes → quadro → peso → estável) é o mesmo da balança real e aparece igual no "Testar leitura".
 *
 * Física de mentira, mas realista: ao pôr o produto, nos primeiros ~120 ms a balança responde "IIIII" (instável),
 * depois o número oscila em volta do peso certo (passo de 5 g, como a Prix até 15 kg) diminuindo até parar
 * entre 0,5 e 1 s. Pesos de 300 g a 2,5 kg.
 */
import { ENQ, ETX, STX } from './protocolos.ts';
import type { Transporte } from './motor.ts';

export interface Prato {
  alvo: number;
  colocadoEm: number;
  /** Instante em que para de oscilar. */
  assentaEm: number;
}

const DIVISAO = 5; // g
const CAPACIDADE = 15_000;
const TEMPO_INSTAVEL_TOTAL = 120;

export function arredondarDivisao(m: number): number {
  return Math.max(0, Math.round(m / DIVISAO) * DIVISAO);
}

/** Peso que a balança mostra no instante `agora` (null = ainda "IIIII"). */
export function pesoNoInstante(prato: Prato | null, agora: number, aleatorio: () => number): number | null {
  if (!prato) return 0;
  const decorrido = agora - prato.colocadoEm;
  if (decorrido < TEMPO_INSTAVEL_TOTAL) return null;
  if (agora >= prato.assentaEm) return prato.alvo;
  const falta = 1 - (decorrido - TEMPO_INSTAVEL_TOTAL) / Math.max(1, prato.assentaEm - prato.colocadoEm - TEMPO_INSTAVEL_TOTAL);
  const amplitude = Math.max(prato.alvo * 0.06, 30) * falta;
  return arredondarDivisao(prato.alvo + amplitude * (aleatorio() * 2 - 1));
}

/** Quadro Toledo Prix: STX + PPPPP (gramas) + ETX; IIIII instável; SSSSS acima da capacidade. */
export function quadroToledo(milesimos: number | null): Uint8Array {
  const campo = milesimos === null ? 'IIIII' : milesimos > CAPACIDADE ? 'SSSSS' : String(milesimos).padStart(5, '0');
  return new Uint8Array([STX, ...Array.from(campo, (c) => c.charCodeAt(0)), ETX]);
}

export interface OpcoesSimulador {
  agora?: () => number;
  aleatorio?: () => number;
  /** Atraso da resposta, como numa serial de verdade (ms). */
  atrasoMs?: number;
}

/** O "aparelho": prato, cabo e as conexões abertas. */
export class BalancaSimulada {
  prato: Prato | null = null;
  caboSolto = false;
  private readonly agora: () => number;
  private readonly aleatorio: () => number;
  readonly atrasoMs: number;
  private readonly abertas = new Set<{ cair: (e: Error) => void }>();

  constructor(opcoes: OpcoesSimulador = {}) {
    this.agora = opcoes.agora ?? (() => Date.now());
    this.aleatorio = opcoes.aleatorio ?? Math.random;
    this.atrasoMs = opcoes.atrasoMs ?? 25;
  }

  /** Põe um produto no prato (sem `alvo`: peso aleatório de 300 g a 2,5 kg). */
  colocar(alvo?: number): number {
    const peso = arredondarDivisao(alvo ?? 300 + this.aleatorio() * 2200);
    const agora = this.agora();
    this.prato = { alvo: peso, colocadoEm: agora, assentaEm: agora + 500 + this.aleatorio() * 500 };
    return peso;
  }

  retirar(): void {
    this.prato = null;
  }

  resposta(): Uint8Array {
    return quadroToledo(pesoNoInstante(this.prato, this.agora(), this.aleatorio));
  }

  /** Simula o cabo/adaptador USB sendo tirado: as conexões abertas caem e novas falham até `religarCabo()`. */
  soltarCabo(): void {
    this.caboSolto = true;
    for (const a of this.abertas) a.cair(new Error('cabo da balança simulada solto'));
    this.abertas.clear();
  }

  religarCabo(): void {
    this.caboSolto = false;
  }

  /** Abre uma "porta" para o motor. */
  async abrir(): Promise<Transporte> {
    if (this.caboSolto) throw new Error('balança simulada sem cabo');
    let aoReceber: ((b: Uint8Array) => void) | null = null;
    let terminar: { ok: () => void; cair: (e: Error) => void } | null = null;
    let aberta = true;
    const conexao = { cair: (e: Error) => terminar?.cair(e) };
    this.abertas.add(conexao);
    return {
      descricao: 'Balança simulada',
      escrever: async (bytes) => {
        if (!aberta) throw new Error('porta fechada');
        if (this.caboSolto) throw new Error('cabo da balança simulada solto');
        if (!bytes.includes(ENQ)) return;
        const resposta = this.resposta();
        setTimeout(() => aberta && aoReceber?.(resposta), this.atrasoMs);
      },
      ler: (fn) =>
        new Promise<void>((ok, cair) => {
          aoReceber = fn;
          terminar = { ok, cair };
          if (!aberta) ok();
        }),
      fechar: async () => {
        aberta = false;
        this.abertas.delete(conexao);
        terminar?.ok();
      },
    };
  }
}
