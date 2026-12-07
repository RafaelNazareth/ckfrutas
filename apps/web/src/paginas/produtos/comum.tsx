/** Peças usadas pela lista e pelo detalhe de produto. */
import { useState } from 'react';
import { api, mensagemDeErro } from '../../api/cliente.ts';
import type { Produto } from '../../api/tipos.ts';
import { useAvisos } from '../../componentes/index.ts';
import e from './Produtos.module.css';

/** GET /api/categorias */
export interface Categoria {
  id: string;
  nome: string;
  ordem: number;
}

/** "Acabou o morango": POST /api/produtos/:id/esgotado. Devolve o produto atualizado (ou null se falhou). */
export function useMarcarEsgotado() {
  const avisos = useAvisos();
  const [mudando, setMudando] = useState<string | null>(null);

  async function alternar(p: Produto): Promise<Produto | null> {
    setMudando(p.id);
    try {
      const novo = await api<Produto>('POST', `/api/produtos/${p.id}/esgotado`, { esgotado: !p.esgotadoManual });
      avisos.sucesso(novo.esgotadoManual ? `${p.nome}: marcado como esgotado` : `${p.nome}: disponível de novo`);
      return novo;
    } catch (x) {
      avisos.erro(mensagemDeErro(x));
      return null;
    } finally {
      setMudando(null);
    }
  }

  return { alternar, mudando };
}

/**
 * Selos de estado da linha. "Esgotado" e "Inativo" sempre aparecem; o selo do site só quando foge do comum
 * (`site`): se quase tudo está no site, marca só quem está fora — e vice-versa — para não poluir a lista.
 */
export function Selos({ produto, site = 'NO_SITE' }: { produto: Produto; site?: 'NO_SITE' | 'FORA_DO_SITE' | null }) {
  const mostrarNoSite = site === 'NO_SITE' && produto.vendidoOnline && produto.ativo;
  const mostrarFora = site === 'FORA_DO_SITE' && !produto.vendidoOnline && produto.ativo;
  if (!produto.esgotadoManual && produto.ativo && !mostrarNoSite && !mostrarFora) return null;
  return (
    <span className={e.selos}>
      {produto.esgotadoManual && produto.ativo && <span className="selo selo--alerta">Esgotado</span>}
      {!produto.ativo && <span className="selo">Inativo</span>}
      {mostrarNoSite && <span className="selo">No site</span>}
      {mostrarFora && <span className="selo">Fora do site</span>}
    </span>
  );
}
