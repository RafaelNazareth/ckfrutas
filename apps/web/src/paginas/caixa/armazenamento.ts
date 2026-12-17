/**
 * Armazenamento local do caixa. A tela usa a versão IndexedDB (armazenamentoDexie.ts);
 * os testes usam a versão em memória abaixo — as duas seguem o mesmo contrato.
 */
import type { CatalogoCaixa, ClientesGuardados, StatusFila, VendaFila } from './tipos.ts';
import { gerarUuid } from './uuid.ts';

export interface ArmazenamentoCaixa {
  lerCatalogo(): Promise<CatalogoCaixa | null>;
  gravarCatalogo(c: CatalogoCaixa): Promise<void>;
  lerClientes(): Promise<ClientesGuardados | null>;
  gravarClientes(c: ClientesGuardados): Promise<void>;

  /** Id deste caixa: gerado uma vez e guardado para sempre. */
  dispositivoId(): Promise<string>;

  /**
   * Reserva a próxima sequência e grava a venda NA MESMA TRANSAÇÃO (sem buraco, sem venda pela metade).
   * `montar` recebe a sequência e devolve a venda pronta.
   */
  adicionarVenda(montar: (sequencia: number) => VendaFila): Promise<VendaFila>;

  /** Vendas da fila em ordem de sequência; `status` filtra. */
  listarVendas(status?: StatusFila): Promise<VendaFila[]>;
  /** Grava as vendas (mesma chave `id`), em uma transação. */
  atualizarVendas(vendas: readonly VendaFila[]): Promise<void>;
  /**
   * Apaga do aparelho as vendas JÁ NO SERVIDOR (ENVIADA/RESOLVIDA) criadas antes de `antesDe` (ISO). Nunca toca em
   * PENDENTE/REJEITADA. O servidor guarda tudo; o aparelho não precisa do histórico (achado infra-06). Devolve quantas.
   */
  podarEnviadas(antesDe: string): Promise<number>;
}

/** Status que já estão no servidor (podem sair do aparelho). */
export const STATUS_PODAVEIS: readonly StatusFila[] = ['ENVIADA', 'RESOLVIDA'];

export function porSequencia(a: VendaFila, b: VendaFila): number {
  return a.sequencia - b.sequencia;
}

/** Implementação em memória (testes e navegador sem IndexedDB — aí nada sobrevive a recarregar). */
export class ArmazenamentoMemoria implements ArmazenamentoCaixa {
  private catalogo: CatalogoCaixa | null = null;
  private clientes: ClientesGuardados | null = null;
  private id: string | null = null;
  private ultimaSequencia = 0;
  readonly vendas = new Map<string, VendaFila>();

  constructor(private readonly gerarId: () => string = gerarUuid) {}

  async lerCatalogo() {
    return clonar(this.catalogo);
  }
  async gravarCatalogo(c: CatalogoCaixa) {
    this.catalogo = clonar(c);
  }
  async lerClientes() {
    return clonar(this.clientes);
  }
  async gravarClientes(c: ClientesGuardados) {
    this.clientes = clonar(c);
  }
  async dispositivoId() {
    this.id ??= this.gerarId();
    return this.id;
  }
  async adicionarVenda(montar: (sequencia: number) => VendaFila) {
    const venda = montar(this.ultimaSequencia + 1); // se montar lançar erro, a sequência não avança
    this.ultimaSequencia = venda.sequencia;
    this.vendas.set(venda.id, clonar(venda));
    return clonar(venda);
  }
  async listarVendas(status?: StatusFila) {
    return [...this.vendas.values()]
      .filter((v) => !status || v.status === status)
      .sort(porSequencia)
      .map(clonar);
  }
  async atualizarVendas(vendas: readonly VendaFila[]) {
    for (const v of vendas) this.vendas.set(v.id, clonar(v));
  }
  async podarEnviadas(antesDe: string) {
    let n = 0;
    for (const v of [...this.vendas.values()]) {
      if (STATUS_PODAVEIS.includes(v.status) && v.criadaEm < antesDe) {
        this.vendas.delete(v.id);
        n += 1;
      }
    }
    return n;
  }
}

function clonar<T>(v: T): T {
  return v === null || v === undefined ? v : structuredClone(v);
}
