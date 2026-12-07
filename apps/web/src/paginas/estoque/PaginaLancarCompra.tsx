import { useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router';
import { UNIDADES } from '@frutas/dominio';
import { api, ErroApi, mensagemDeErro } from '../../api/cliente.ts';
import type { Produto } from '../../api/tipos.ts';
import {
  Aviso,
  AreaTexto,
  Botao,
  CabecalhoPagina,
  Campo,
  CampoDinheiro,
  CampoQuantidade,
  Carregando,
  Selecao,
  useAvisos,
} from '../../componentes/index.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { formatarDinheiro, formatarQuantidade, hojeNaLoja } from '../../formatos.ts';
import {
  custoUnitario,
  errosDaApiParaForm,
  itemVazio,
  limparErrosDoItem,
  montarCompra,
  resumoCompra,
  subtotalItem,
  type Fornecedor,
  type ItemCompraForm,
  type ModoCusto,
} from './logica.ts';
import { SeletorProduto } from './SeletorProduto.tsx';
import css from './Estoque.module.css';

/** Rota /estoque/compra — entrada de mercadoria com vários itens (pensada para lançar no CEASA pelo celular). */
export function PaginaLancarCompra() {
  const navegar = useNavigate();
  const avisos = useAvisos();
  const hoje = hojeNaLoja();
  const produtosConsulta = useConsulta<Produto[]>('/api/produtos');
  const fornecedoresConsulta = useConsulta<Fornecedor[]>('/api/fornecedores');

  const proximaChave = useRef(1);
  const novaChave = () => `i${proximaChave.current++}`;
  const [fornecedorId, setFornecedorId] = useState('');
  const [data, setData] = useState(hoje);
  const [observacao, setObservacao] = useState('');
  const [itens, setItens] = useState<ItemCompraForm[]>(() => [itemVazio('i0')]);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  const [focarNovo, setFocarNovo] = useState(false);

  const produtos = produtosConsulta.dados ?? [];
  const fornecedores = useMemo(() => (fornecedoresConsulta.dados ?? []).filter((f) => f.ativo), [fornecedoresConsulta.dados]);
  const resumo = resumoCompra(itens);

  function mudarItem(chave: string, indice: number, mudanca: Partial<ItemCompraForm>) {
    setItens((l) => l.map((i) => (i.chave === chave ? { ...i, ...mudanca } : i)));
    setErros((e) => limparErrosDoItem(e, indice, mudanca));
  }

  /** Mudou o campo: o erro dele some. */
  function limparErro(campo: string) {
    setErros((e) => (e[campo] ? { ...e, [campo]: '' } : e));
  }

  function adicionarItem() {
    setFocarNovo(true);
    setItens((l) => [...l, itemVazio(novaChave())]);
  }

  function removerItem(chave: string) {
    setItens((l) => (l.length === 1 ? [itemVazio(novaChave())] : l.filter((i) => i.chave !== chave)));
    setErros({});
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const r = montarCompra({ fornecedorId, data, observacao, itens }, hoje);
    if (!r.ok) {
      setErros(r.erros);
      avisos.erro('Confira os campos marcados');
      return;
    }
    setErros({});
    setSalvando(true);
    try {
      await api('POST', '/api/compras', r.corpo);
      const n = r.corpo.itens.length;
      avisos.sucesso(`Compra lançada (${n} ${n === 1 ? 'item' : 'itens'})`);
      navegar('/estoque');
    } catch (x) {
      if (x instanceof ErroApi) setErros(errosDaApiParaForm(x.porCampo(), r.indices));
      avisos.erro(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  if (produtosConsulta.carregando && !produtosConsulta.dados) {
    return (
      <>
        <CabecalhoPagina titulo="Lançar compra" voltarPara="/estoque" />
        <Carregando texto="Buscando produtos…" />
      </>
    );
  }

  return (
    <>
      <CabecalhoPagina titulo="Lançar compra" subtitulo="Mercadoria que chegou: soma no estoque." voltarPara="/estoque" />
      {produtosConsulta.erro && (
        <Aviso
          tipo="erro"
          acao={
            <Botao variante="discreto" onClick={produtosConsulta.recarregar}>
              Tentar de novo
            </Botao>
          }
        >
          {produtosConsulta.erro}
        </Aviso>
      )}
      {produtosConsulta.dados && produtos.length === 0 && (
        <Aviso tipo="info">Nenhum produto cadastrado ainda. Cadastre os produtos antes de lançar compras.</Aviso>
      )}

      <form className={`painel ${css.formPainel}`} onSubmit={salvar} noValidate>
        <section className={css.secaoForm} aria-labelledby="compra-de-quem">
          <header className={css.secaoCabecalho}>
            <h2 className={css.tituloSecao} id="compra-de-quem">
              De quem e quando
            </h2>
            <p>Fornecedor é opcional; a data não pode ser no futuro.</p>
          </header>
          <div className={css.secaoCampos}>
            <EscolhaFornecedor
              fornecedores={fornecedores}
              carregando={fornecedoresConsulta.carregando}
              erroLista={fornecedoresConsulta.erro}
              valor={fornecedorId}
              aoMudar={(f) => {
                setFornecedorId(f);
                limparErro('fornecedorId');
              }}
              erro={erros.fornecedorId}
              aoCadastrar={(f) => {
                fornecedoresConsulta.recarregar();
                setFornecedorId(f);
              }}
            />
            <Campo
              rotulo="Data da compra"
              type="date"
              value={data}
              max={hoje}
              onChange={(e) => {
                setData(e.target.value);
                limparErro('data');
              }}
              erro={erros.data}
              required
            />
          </div>
        </section>

        <section className={css.secaoForm} aria-labelledby="compra-itens">
          <header className={css.secaoCabecalho}>
            <h2 className={css.tituloSecao} id="compra-itens">
              O que comprou
            </h2>
            <p>Um item por produto. Enter passa da quantidade para o custo e abre o próximo item.</p>
          </header>
          <div className={css.secaoCampos}>
            {erros.itens && <Aviso tipo="erro">{erros.itens}</Aviso>}
            <ol className={css.itens}>
              {itens.map((item, idx) => (
                <LinhaItem
                  key={item.chave}
                  numero={idx + 1}
                  item={item}
                  produtos={produtos}
                  erros={{
                    produto: erros[`itens.${idx}.produtoId`],
                    quantidade: erros[`itens.${idx}.quantidadeMilesimos`],
                    custo: erros[`itens.${idx}.custoUnitarioCentavos`],
                  }}
                  focar={focarNovo && idx === itens.length - 1}
                  podeRemover={itens.length > 1 || item.produto !== null}
                  aoMudar={(m) => mudarItem(item.chave, idx, m)}
                  aoRemover={() => removerItem(item.chave)}
                  aoAdicionar={adicionarItem}
                />
              ))}
            </ol>
            <div className="botoes">
              <Botao variante="secundario" icone="mais" onClick={adicionarItem}>
                Adicionar item
              </Botao>
            </div>
          </div>
        </section>

        <section className={css.secaoForm} aria-labelledby="compra-obs">
          <header className={css.secaoCabecalho}>
            <h2 className={css.tituloSecao} id="compra-obs">
              Observação
            </h2>
            <p>Número da nota, forma de pagamento…</p>
          </header>
          <div className={css.secaoCampos}>
            <AreaTexto
              rotulo="Observação (opcional)"
              value={observacao}
              onChange={(e) => {
                setObservacao(e.target.value);
                limparErro('observacao');
              }}
              erro={erros.observacao}
              maxLength={500}
              rows={2}
              placeholder="Ex.: nota 1234, pago no Pix"
            />
          </div>
        </section>

        <div className={css.totalCompra}>
          <div>
            <div className={css.totalRotulo}>
              Total · {resumo.itensPreenchidos} {resumo.itensPreenchidos === 1 ? 'item' : 'itens'}
            </div>
            <div className={css.totalValor}>{formatarDinheiro(resumo.totalCentavos)}</div>
            {resumo.itensSemCusto > 0 && (
              <div className={css.totalNota}>
                {resumo.itensSemCusto} {resumo.itensSemCusto === 1 ? 'item sem custo' : 'itens sem custo'} (fica fora do total)
              </div>
            )}
          </div>
          <Botao type="submit" carregando={salvando} disabled={produtos.length === 0}>
            Lançar compra
          </Botao>
        </div>
      </form>
    </>
  );
}

// ---------- uma linha da compra ----------

interface PropsLinha {
  numero: number;
  item: ItemCompraForm;
  produtos: readonly Produto[];
  erros: { produto?: string; quantidade?: string; custo?: string };
  focar: boolean;
  podeRemover: boolean;
  aoMudar: (m: Partial<ItemCompraForm>) => void;
  aoRemover: () => void;
  aoAdicionar: () => void;
}

function LinhaItem({ numero, item, produtos, erros, focar, podeRemover, aoMudar, aoRemover, aoAdicionar }: PropsLinha) {
  const idCusto = useId();
  // Enter não envia a compra no meio: quantidade → custo → novo item.
  const enterVai = (acao: () => void) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    acao();
  };
  const p = item.produto;
  const unidade = p?.unidade ?? 'KG';
  const abrev = UNIDADES[unidade].abreviacao;
  const sub = subtotalItem(item);
  const unit = custoUnitario(item);

  return (
    <li className={css.item}>
      <div className={css.itemTopo}>
        <span className={css.itemNumero}>Item {numero}</span>
        {podeRemover && (
          <Botao variante="discreto" onClick={aoRemover} aria-label={`Remover item ${numero}`}>
            Remover
          </Botao>
        )}
      </div>
      <SeletorProduto
        rotulo="Produto"
        produtos={produtos}
        valor={p}
        aoMudar={(novo) =>
          aoMudar({ produto: novo ? (produtos.find((x) => x.id === novo.id) ?? null) : null, quantidadeMilesimos: null })
        }
        erro={erros.produto}
        autoFocus={focar}
      />
      {p && (
        <>
          <div className={css.itemCampos}>
            <CampoQuantidade
              rotulo="Quantidade"
              unidade={unidade}
              valor={item.quantidadeMilesimos}
              aoMudar={(q) => aoMudar({ quantidadeMilesimos: q })}
              erro={erros.quantidade}
              autoFocus
              required
              enterKeyHint="next"
              onKeyDown={enterVai(() => document.getElementById(idCusto)?.focus())}
            />
            <CampoDinheiro
              rotulo={item.modoCusto === 'UNITARIO' ? `Custo por ${abrev}` : 'Custo total do item'}
              valor={item.custoCentavos}
              aoMudar={(c) => aoMudar({ custoCentavos: c })}
              erro={erros.custo}
              dica="Opcional"
              id={idCusto}
              enterKeyHint="next"
              onKeyDown={enterVai(aoAdicionar)}
            />
          </div>
          <div className={css.modoCusto} role="group" aria-label="Como informar o custo">
            {(['UNITARIO', 'TOTAL'] as ModoCusto[]).map((m) => (
              <button key={m} type="button" aria-pressed={item.modoCusto === m} onClick={() => aoMudar({ modoCusto: m })}>
                {m === 'UNITARIO' ? `Por ${abrev}` : 'Total pago'}
              </button>
            ))}
          </div>
          <div className={css.subtotal}>
            <span>
              {item.quantidadeMilesimos ? formatarQuantidade(item.quantidadeMilesimos, unidade) : '—'}
              {item.modoCusto === 'TOTAL' && unit !== null && ` · ${formatarDinheiro(unit)}/${abrev}`}
            </span>
            <strong>{sub === null ? 'sem custo' : formatarDinheiro(sub)}</strong>
          </div>
          {item.modoCusto === 'TOTAL' && sub !== null && item.custoCentavos !== null && sub !== item.custoCentavos && (
            <p className="texto-suave">
              O sistema guarda o custo por {abrev} arredondado: o total fica {formatarDinheiro(sub)}.
            </p>
          )}
        </>
      )}
    </li>
  );
}

// ---------- fornecedor: escolher ou cadastrar rápido ----------

interface PropsFornecedor {
  fornecedores: readonly Fornecedor[];
  carregando: boolean;
  erroLista: string | null;
  valor: string;
  aoMudar: (id: string) => void;
  erro?: string;
  aoCadastrar: (id: string) => void;
}

function EscolhaFornecedor({ fornecedores, carregando, erroLista, valor, aoMudar, erro, aoCadastrar }: PropsFornecedor) {
  const avisos = useAvisos();
  const [novo, setNovo] = useState(false);
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [errosNovo, setErrosNovo] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);

  async function cadastrar() {
    if (!nome.trim()) return setErrosNovo({ nome: 'Informe o nome do fornecedor' });
    setSalvando(true);
    try {
      const corpo: { nome: string; telefone?: string } = { nome: nome.trim() };
      if (telefone.trim()) corpo.telefone = telefone.trim();
      const { id } = await api<{ id: string }>('POST', '/api/fornecedores', corpo);
      avisos.sucesso('Fornecedor cadastrado');
      aoCadastrar(id);
      setNovo(false);
      setNome('');
      setTelefone('');
      setErrosNovo({});
    } catch (x) {
      if (x instanceof ErroApi) setErrosNovo(x.porCampo());
      avisos.erro(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  if (novo) {
    return (
      <div className={css.novoFornecedor}>
        <Campo
          rotulo="Nome do fornecedor"
          value={nome}
          onChange={(e) => setNome(e.target.value)}
          erro={errosNovo.nome}
          maxLength={120}
          autoFocus
          required
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void cadastrar();
            }
          }}
        />
        <Campo
          rotulo="Telefone (opcional)"
          type="tel"
          inputMode="tel"
          value={telefone}
          onChange={(e) => setTelefone(e.target.value)}
          erro={errosNovo.telefone}
          maxLength={30}
        />
        <div className="botoes">
          <Botao carregando={salvando} onClick={cadastrar}>
            Cadastrar fornecedor
          </Botao>
          <Botao variante="discreto" onClick={() => setNovo(false)}>
            Cancelar
          </Botao>
        </div>
      </div>
    );
  }

  return (
    <div className={css.fornecedorLinha}>
      <Selecao
        rotulo="Fornecedor (opcional)"
        value={valor}
        onChange={(e) => aoMudar(e.target.value)}
        opcoes={fornecedores.map((f) => ({ valor: f.id, rotulo: f.nome }))}
        vazio={carregando && fornecedores.length === 0 ? 'Carregando…' : 'Sem fornecedor'}
        erro={erro ?? erroLista}
      />
      <Botao variante="secundario" icone="mais" onClick={() => setNovo(true)}>
        Novo fornecedor
      </Botao>
    </div>
  );
}
