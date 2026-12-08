/**
 * /produtos?importar=planilha — importação de produtos por planilha (doc 23). Só ADMIN (produto.editar).
 * Cria pelas rotas de sempre: POST /api/produtos (novo), PATCH /api/produtos/:id (só preços), POST /api/categorias.
 */
import { useCallback, useRef } from 'react';
import { analisarPlanilhaProdutos, modeloPlanilhaProdutos, normalizarTexto, type ItemPreviaProduto } from '@frutas/dominio';
import { api } from '../../api/cliente.ts';
import type { Produto } from '../../api/tipos.ts';
import { Aviso, CabecalhoPagina } from '../../componentes/index.ts';
import { formatarDinheiro } from '../../formatos.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import type { Categoria } from './comum.tsx';
import { AssistenteImportacao, type ColunaModelo } from './importacao/AssistenteImportacao.tsx';
import css from './importacao/Importacao.module.css';

const COLUNAS: ColunaModelo[] = [
  { nome: 'Código', explicacao: 'Número do livrinho (1 a 99999). Se deixar vazio, o sistema dá o próximo número livre.' },
  { nome: 'Nome', obrigatoria: true, explicacao: 'Como aparece no caixa e no site. Ex.: Banana prata.' },
  { nome: 'Como vende', obrigatoria: true, explicacao: 'kg, unidade, bandeja, caixa, copo, garrafa ou dúzia.' },
  { nome: 'Preço', obrigatoria: true, explicacao: 'Preço de varejo, do jeito que escreve: 8,99 ou R$ 8,99.' },
  { nome: 'Preço atacado', explicacao: 'Opcional. Deixe vazio se for o mesmo do varejo.' },
  { nome: 'Categoria', explicacao: 'Opcional. Ex.: Frutas, Preparados. Categoria nova é criada sozinha.' },
  { nome: 'Código de barras', explicacao: 'Só para produto de fábrica (EAN de 8 ou 13 números). Formate a coluna como Texto no Excel.' },
  { nome: 'Vender no site', explicacao: 'sim ou não (vazio = não aparece no site).' },
  { nome: 'Descrição no site', explicacao: 'Opcional. Texto curto que aparece na loja virtual.' },
  { nome: 'Estoque mínimo', explicacao: 'Opcional (acrescente a coluna se quiser). Abaixo disso o produto aparece em "Repor". Ex.: 5 ou 2,500 kg.' },
];

export function ImportarProdutos() {
  const { pode } = useSessao();
  const categorias = useRef<Map<string, Promise<string>> | null>(null);

  const analisar = useCallback(async (texto: string) => {
    const produtos = await api<Produto[]>('GET', '/api/produtos?incluirInativos=true');
    return analisarPlanilhaProdutos(texto, produtos);
  }, []);

  /** Id da categoria pelo nome (sem acento/caixa); cria a que faltar uma vez só. */
  async function categoriaId(nome: string | null): Promise<string | null> {
    if (!nome) return null;
    if (!categorias.current) {
      const lista = await api<Categoria[]>('GET', '/api/categorias');
      categorias.current = new Map(lista.map((c) => [normalizarTexto(c.nome), Promise.resolve(c.id)]));
    }
    const chave = normalizarTexto(nome);
    let id = categorias.current.get(chave);
    if (!id) {
      id = api<{ id: string }>('POST', '/api/categorias', { nome }).then((r) => r.id);
      categorias.current.set(chave, id);
      id.catch(() => categorias.current?.delete(chave));
    }
    return id;
  }

  async function enviar(i: ItemPreviaProduto): Promise<string> {
    if (i.acao === 'ATUALIZAR' && i.existente && i.atualizar) {
      await api('PATCH', `/api/produtos/${i.existente.id}`, i.atualizar);
      return i.mudancas.join(' · ');
    }
    const d = i.dados;
    if (i.acao !== 'CRIAR' || !d) throw new Error('linha sem dados para importar');
    await api('POST', '/api/produtos', {
      codigoCurto: d.codigoCurto,
      nome: d.nome,
      unidade: d.unidade,
      precoCentavos: d.precoCentavos,
      precoAtacadoCentavos: d.precoAtacadoCentavos ?? undefined,
      categoriaId: (await categoriaId(d.categoria)) ?? undefined,
      vendidoOnline: d.vendidoOnline ?? undefined,
      codigosBarras: d.codigosBarras.length ? d.codigosBarras : undefined,
      descricaoSite: d.descricaoSite ?? undefined,
      estoqueMinimoMilesimos: d.estoqueMinimoMilesimos ?? undefined,
    });
    return `Cadastrado com o código ${d.codigoCurto}`;
  }

  if (!pode('produto.editar')) {
    return (
      <section>
        <CabecalhoPagina titulo="Importar produtos" voltarPara="/produtos" />
        <Aviso tipo="erro">Só um administrador pode importar produtos e preços.</Aviso>
      </section>
    );
  }

  return (
    <AssistenteImportacao<ItemPreviaProduto>
      titulo="Importar produtos"
      subtitulo="Cadastre muitos produtos de uma vez, ou atualize preços, a partir de uma planilha."
      voltarPara="/produtos"
      modelo={{
        arquivo: 'modelo-produtos.csv',
        gerar: modeloPlanilhaProdutos,
        colunas: COLUNAS,
        dica: 'Produto que já existe (mesmo código ou mesmo nome) não é duplicado: só os preços são atualizados.',
      }}
      analisar={analisar}
      nomes={{
        item: 'Produto',
        rotuloAtualizar: 'Atualizar preço',
        criar: ['produto novo', 'produtos novos'],
        atualizar: ['preço atualizado', 'preços atualizados'],
        igual: ['produto já está igual', 'produtos já estão iguais'],
      }}
      colunaExtra={{
        titulo: 'Código · preço',
        alinhar: 'direita',
        celula: (i) =>
          i.dados ? (
            <span className={css.precos}>
              <span className="numero">nº {i.dados.codigoCurto}</span>
              <strong className="numero">{formatarDinheiro(i.dados.precoCentavos)}</strong>
              {i.dados.precoAtacadoCentavos !== null && (
                <span className="numero texto-suave">atacado {formatarDinheiro(i.dados.precoAtacadoCentavos)}</span>
              )}
            </span>
          ) : (
            <span className="texto-suave">—</span>
          ),
      }}
      antesDeEnviar={() => {
        categorias.current = null;
      }}
      enviar={enviar}
      destino={{ para: '/produtos', texto: 'Ver produtos' }}
    />
  );
}
