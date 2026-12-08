/**
 * Freio simples por chave (ex.: endereço IP) para rotas públicas sem login, como o "Avise-me quando chegar":
 * no máximo `maximo` pedidos por `janelaMs`. Mesmo espírito do LimiteLogin (limiteLogin.ts): fica em memória,
 * reiniciar a API zera (aceitável com uma API só).
 */
export class LimiteTaxa {
  private readonly mapa = new Map<string, number[]>();
  private readonly agora: () => number;

  constructor(
    private readonly maximo: number,
    private readonly janelaMs: number,
    opcoes: { agora?: () => number } = {},
  ) {
    this.agora = opcoes.agora ?? Date.now;
  }

  /** Conta o pedido e diz se pode seguir. Se passou do limite, devolve em quantos segundos libera. */
  registrar(chave: string): { permitido: true } | { permitido: false; esperarSegundos: number } {
    const t = this.agora();
    const vezes = (this.mapa.get(chave) ?? []).filter((v) => t - v < this.janelaMs);
    if (vezes.length >= this.maximo) {
      this.mapa.set(chave, vezes);
      return { permitido: false, esperarSegundos: Math.max(1, Math.ceil((vezes[0]! + this.janelaMs - t) / 1000)) };
    }
    vezes.push(t);
    this.mapa.set(chave, vezes);
    if (this.mapa.size > 10_000) this.limpar(t);
    return { permitido: true };
  }

  private limpar(t: number): void {
    for (const [k, vezes] of this.mapa) if (vezes.every((v) => t - v >= this.janelaMs)) this.mapa.delete(k);
  }
}
