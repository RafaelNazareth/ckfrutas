/**
 * Catálogo e clientes guardados no caixa. Ao abrir (e periodicamente) baixa do servidor;
 * sem rede, usa o que estiver guardado. `?versao=` evita baixar tudo de novo quando nada mudou.
 */
import type { ArmazenamentoCaixa } from './armazenamento.ts';
import type { CatalogoCaixa, ClienteCaixa, ClientesGuardados, RespostaCatalogo } from './tipos.ts';

export type BuscarCatalogo = (versaoGuardada: string | null) => Promise<RespostaCatalogo>;

export interface EstadoCatalogo {
  catalogo: CatalogoCaixa | null;
  /** SERVIDOR = conferido agora com a API; GUARDADO = cópia local (sem rede ou erro). */
  origem: 'SERVIDOR' | 'GUARDADO' | 'NENHUM';
  erro?: unknown;
}

export async function atualizarCatalogo(arm: ArmazenamentoCaixa, buscar: BuscarCatalogo): Promise<EstadoCatalogo> {
  const guardado = await arm.lerCatalogo();
  try {
    const r = await buscar(guardado?.versao ?? null);
    if (!r.alterado) {
      if (guardado && guardado.versao === r.versao) return { catalogo: guardado, origem: 'SERVIDOR' };
      // Servidor disse "não mudou" mas não temos essa versão: pede completo.
      const completo = await buscar(null);
      if (!completo.alterado) throw new Error('catálogo sem conteúdo');
      return { catalogo: await guardar(arm, completo), origem: 'SERVIDOR' };
    }
    return { catalogo: await guardar(arm, r), origem: 'SERVIDOR' };
  } catch (erro) {
    return { catalogo: guardado, origem: guardado ? 'GUARDADO' : 'NENHUM', erro };
  }
}

async function guardar(arm: ArmazenamentoCaixa, r: CatalogoCaixa & { alterado: true }): Promise<CatalogoCaixa> {
  const c: CatalogoCaixa = {
    versao: r.versao,
    geradoEm: r.geradoEm,
    produtos: r.produtos,
    contasRecebimento: r.contasRecebimento,
    formasPagamento: r.formasPagamento,
  };
  await arm.gravarCatalogo(c);
  return c;
}

/** Só clientes ativos, só os campos que o caixa usa, em ordem alfabética. */
export function prepararClientes(lista: readonly (ClienteCaixa & { ativo?: boolean })[], agora: string): ClientesGuardados {
  return {
    baixadoEm: agora,
    clientes: lista
      .filter((c) => c.ativo !== false)
      .map((c) => ({ id: c.id, nome: c.nome, tipo: c.tipo }))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
  };
}
