/**
 * Armazenamento do caixa no IndexedDB (via Dexie). Banco "frutas-caixa":
 * - `vendas`: fila de vendas (chave `id`, índices `sequencia` e `status`);
 * - `meta`: chave/valor (dispositivoId, ultimaSequencia, catalogo, clientes).
 * Se mudar o formato, crie `this.version(2)` — nunca altere a versão 1 (o caixa pode ter fila não enviada).
 */
import { Dexie, type Table } from 'dexie';
import { porSequencia, STATUS_PODAVEIS, type ArmazenamentoCaixa } from './armazenamento.ts';
import type { CatalogoCaixa, ClientesGuardados, StatusFila, VendaFila } from './tipos.ts';
import { gerarUuid } from './uuid.ts';

interface Meta {
  chave: string;
  valor: unknown;
}

class BancoCaixa extends Dexie {
  vendas!: Table<VendaFila, string>;
  meta!: Table<Meta, string>;

  constructor() {
    super('frutas-caixa');
    this.version(1).stores({
      vendas: 'id, sequencia, status',
      meta: 'chave',
    });
  }
}

export class ArmazenamentoDexie implements ArmazenamentoCaixa {
  private readonly db = new BancoCaixa();

  private async lerMeta<T>(chave: string): Promise<T | null> {
    const m = await this.db.meta.get(chave);
    return m ? (m.valor as T) : null;
  }

  private async gravarMeta(chave: string, valor: unknown): Promise<void> {
    await this.db.meta.put({ chave, valor });
  }

  lerCatalogo() {
    return this.lerMeta<CatalogoCaixa>('catalogo');
  }
  gravarCatalogo(c: CatalogoCaixa) {
    return this.gravarMeta('catalogo', c);
  }
  lerClientes() {
    return this.lerMeta<ClientesGuardados>('clientes');
  }
  gravarClientes(c: ClientesGuardados) {
    return this.gravarMeta('clientes', c);
  }

  async dispositivoId(): Promise<string> {
    return this.db.transaction('rw', this.db.meta, async () => {
      const atual = await this.lerMeta<string>('dispositivoId');
      if (atual) return atual;
      const novo = gerarUuid();
      await this.gravarMeta('dispositivoId', novo);
      return novo;
    });
  }

  async adicionarVenda(montar: (sequencia: number) => VendaFila): Promise<VendaFila> {
    return this.db.transaction('rw', this.db.vendas, this.db.meta, async () => {
      // A maior sequência já gravada também conta (proteção se o contador se perder).
      const contador = (await this.lerMeta<number>('ultimaSequencia')) ?? 0;
      const ultimaNaFila = (await this.db.vendas.orderBy('sequencia').last())?.sequencia ?? 0;
      const venda = montar(Math.max(contador, ultimaNaFila) + 1);
      await this.db.vendas.add(venda);
      await this.gravarMeta('ultimaSequencia', venda.sequencia);
      return venda;
    });
  }

  async listarVendas(status?: StatusFila): Promise<VendaFila[]> {
    const lista = status ? await this.db.vendas.where('status').equals(status).toArray() : await this.db.vendas.toArray();
    return lista.sort(porSequencia);
  }

  async atualizarVendas(vendas: readonly VendaFila[]): Promise<void> {
    await this.db.vendas.bulkPut([...vendas]);
  }

  async podarEnviadas(antesDe: string): Promise<number> {
    // criadaEm é ISO em UTC (toISOString), então a comparação de texto vale como comparação de data.
    return this.db.vendas
      .where('status')
      .anyOf([...STATUS_PODAVEIS])
      .and((v) => v.criadaEm < antesDe)
      .delete();
  }
}

/** IndexedDB existe neste navegador? (modo privado antigo / bloqueio pode não ter) */
export function temIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}
