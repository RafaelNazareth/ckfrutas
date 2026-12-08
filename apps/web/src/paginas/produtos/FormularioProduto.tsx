import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
  CODIGO_CURTO_MAX,
  eanDoLivrinho,
  UNIDADES,
  ehUnidade,
  type Unidade,
} from '@frutas/dominio';
import { api, ErroApi, mensagemDeErro } from '../../api/cliente.ts';
import type { Produto } from '../../api/tipos.ts';
import {
  AreaTexto,
  Aviso,
  Botao,
  BotaoLink,
  CabecalhoPagina,
  Campo,
  CampoDinheiro,
  CampoQuantidade,
  Carregando,
  FotoProduto,
  Selecao,
  useAvisos,
} from '../../componentes/index.ts';
import { formatarDataHora, formatarDinheiro, formatarQuantidade } from '../../formatos.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { CodigoBarras } from '../livrinho/CodigoBarras.tsx';
import { CampoFoto, useFotoProduto } from './CampoFoto.tsx';
import { CodigosFabrica } from './CodigosFabrica.tsx';
import { DadosFiscaisProduto } from '../fiscal/index.tsx';
import { useMarcarEsgotado, type Categoria } from './comum.tsx';
import {
  corpoAlteracoes,
  corpoNovoProduto,
  errosPorCampo,
  formularioDeProduto,
  formularioVazio,
  proximoCodigoCurto,
  validarFormulario,
  type FormProduto,
} from './logica.ts';
import { NovaCategoria } from './NovaCategoria.tsx';
import e from './Produtos.module.css';

const OPCOES_UNIDADE = (Object.keys(UNIDADES) as Unidade[]).map((u) => ({
  valor: u,
  rotulo: `${UNIDADES[u].rotulo} (${UNIDADES[u].abreviacao})`,
}));

function eanSeguro(codigo: string): string | null {
  try {
    return /^\d+$/.test(codigo.trim()) ? eanDoLivrinho(Number(codigo.trim())) : null;
  } catch {
    return null;
  }
}

// ---------- páginas ----------

/** Rota /produtos/novo — só ADMIN (produto.editar). API: POST /api/produtos */
export function PaginaNovoProduto() {
  const todos = useConsulta<Produto[]>('/api/produtos?incluirInativos=true');
  return (
    <section>
      <CabecalhoPagina titulo="Novo produto" voltarPara="/produtos" />
      {todos.erro && <ErroCarregar texto={todos.erro} tentar={todos.recarregar} />}
      {todos.carregando && !todos.dados && <Carregando />}
      {todos.dados && <Formulario todos={todos.dados} />}
    </section>
  );
}

/** Rota /produtos/:id — detalhe; edição só ADMIN. API: GET/PATCH /api/produtos/:id, POST /api/produtos/:id/esgotado */
export function PaginaProduto() {
  const { id = '' } = useParams();
  const { pode } = useSessao();
  const consulta = useConsulta<Produto>(`/api/produtos/${encodeURIComponent(id)}`);
  const todos = useConsulta<Produto[]>(pode('produto.editar') ? '/api/produtos?incluirInativos=true' : null);
  const [atual, setAtual] = useState<Produto | null>(null);
  useEffect(() => setAtual(consulta.dados ?? null), [consulta.dados]);

  const erro = consulta.erro ?? todos.erro;
  const pronto = atual && (!pode('produto.editar') || todos.dados);

  return (
    <section>
      <CabecalhoPagina
        titulo={atual ? `${atual.codigoCurto} · ${atual.nome}` : 'Produto'}
        subtitulo={atual?.categoriaNome ?? undefined}
        voltarPara="/produtos"
      />
      {erro && <ErroCarregar texto={erro} tentar={consulta.erro ? consulta.recarregar : todos.recarregar} />}
      {(consulta.carregando || todos.carregando) && !pronto && !erro && <Carregando />}
      {pronto && atual && (
        <>
          <Resumo produto={atual} aoMudar={setAtual} />
          {pode('produto.editar') ? (
            <Formulario key={atual.id} todos={todos.dados ?? []} original={atual} aoSalvar={setAtual} />
          ) : (
            <Ficha produto={atual} />
          )}
          <DadosFiscaisProduto produtoId={atual.id} />
        </>
      )}
    </section>
  );
}

function ErroCarregar({ texto, tentar }: { texto: string; tentar: () => void }) {
  return (
    <Aviso
      tipo="erro"
      acao={
        <Botao variante="secundario" onClick={tentar}>
          Tentar de novo
        </Botao>
      }
    >
      {texto}
    </Aviso>
  );
}

// ---------- resumo (estoque + esgotado) ----------

function Resumo({ produto, aoMudar }: { produto: Produto; aoMudar: (p: Produto) => void }) {
  const { pode } = useSessao();
  const { alternar, mudando } = useMarcarEsgotado();
  return (
    <div className={`cartao ${e.resumo} ${e.largura}`}>
      <div className={e.resumoNumeros}>
        <div>
          <span className={e.rotulo}>Estoque</span>
          <span className={`${e.valorGrande}${produto.saldoMilesimos < 0 ? ' texto-divida' : ''}`}>
            {formatarQuantidade(produto.saldoMilesimos, produto.unidade)}
          </span>
        </div>
        <div>
          <span className={e.rotulo}>Varejo</span>
          <span className={e.valorGrande}>{formatarDinheiro(produto.precoCentavos)}</span>
        </div>
        <div>
          <span className={e.rotulo}>Situação</span>
          <span className={e.selosResumo}>
            {!produto.ativo ? (
              <span className="selo">Desativado</span>
            ) : produto.esgotadoManual ? (
              <span className="selo selo--alerta">Esgotado</span>
            ) : (
              <span className="selo selo--ok">Disponível</span>
            )}
            {produto.vendidoOnline && produto.ativo && <span className="selo">No site</span>}
            {produto.ativo && produto.abaixoDoMinimo && <span className="selo selo--alerta">Repor</span>}
          </span>
        </div>
      </div>
      {pode('produto.marcar_esgotado') && produto.ativo && (
        <Botao
          variante={produto.esgotadoManual ? 'primario' : 'secundario'}
          carregando={mudando === produto.id}
          onClick={async () => {
            const novo = await alternar(produto);
            if (novo) aoMudar(novo);
          }}
        >
          {produto.esgotadoManual ? 'Marcar disponível' : 'Marcar esgotado'}
        </Botao>
      )}
    </div>
  );
}

// ---------- só leitura (OPERADOR / CONSULTA) ----------

function Ficha({ produto: p }: { produto: Produto }) {
  const u = UNIDADES[p.unidade];
  return (
    <div className={`cartao ${e.largura} ${e.fichaComFoto}`}>
      <FotoProduto nome={p.nome} fotoUrl={p.fotoUrl} tamanho="g" prioridade alt={`Foto de ${p.nome}`} className={e.fichaFoto} />
      <dl className={e.ficha}>
        <div>
          <dt>Código do livrinho</dt>
          <dd>
            <span className={e.codigo}>{p.codigoCurto}</span>
          </dd>
        </div>
        <div>
          <dt>Código de barras do livrinho</dt>
          <dd>
            <CodigoBarras ean={p.eanLivrinho} className={e.barras} />
          </dd>
        </div>
        <div>
          <dt>Unidade</dt>
          <dd>
            {u?.rotulo ?? p.unidade}
            {u && <span className="texto-suave"> · {u.fracionavel ? 'vende fracionado' : 'só quantidade inteira'}</span>}
          </dd>
        </div>
        <div>
          <dt>Preço varejo</dt>
          <dd className="numero">{formatarDinheiro(p.precoCentavos)}</dd>
        </div>
        <div>
          <dt>Preço atacado</dt>
          <dd className="numero">{formatarDinheiro(p.precoAtacadoCentavos)}</dd>
        </div>
        <div>
          <dt>Categoria</dt>
          <dd>{p.categoriaNome ?? 'Sem categoria'}</dd>
        </div>
        <div>
          <dt>Estoque mínimo</dt>
          <dd className="numero">
            {p.estoqueMinimoMilesimos == null ? 'Sem mínimo' : formatarQuantidade(p.estoqueMinimoMilesimos, p.unidade)}
          </dd>
        </div>
        <div>
          <dt>Códigos de fábrica</dt>
          <dd>{p.codigosBarras.length ? p.codigosBarras.join(', ') : 'Nenhum'}</dd>
        </div>
        <div>
          <dt>Botão no caixa</dt>
          <dd>
            {p.botaoCaixa ? 'Sim' : 'Não'}
          </dd>
        </div>
        <div>
          <dt>Aparece no site</dt>
          <dd>{p.vendidoOnline ? 'Sim' : 'Não'}</dd>
        </div>
        <div>
          <dt>Atualizado em</dt>
          <dd>{formatarDataHora(p.atualizadoEm)}</dd>
        </div>
      </dl>
      <p className={`texto-suave ${e.notaFicha}`}>Só a administração altera produto e preço.</p>
    </div>
  );
}

// ---------- formulário (ADMIN) ----------

function Formulario({
  todos,
  original,
  aoSalvar,
}: {
  todos: readonly Produto[];
  original?: Produto;
  aoSalvar?: (p: Produto) => void;
}) {
  const navegar = useNavigate();
  const avisos = useAvisos();
  const categorias = useConsulta<Categoria[]>('/api/categorias');
  const [form, setForm] = useState<FormProduto>(() =>
    original ? formularioDeProduto(original) : formularioVazio(proximoCodigoCurto(todos)),
  );
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  const [criandoCategoria, setCriandoCategoria] = useState(false);
  const foto = useFotoProduto({ produto: original, aoAtualizar: aoSalvar });

  const outros = useMemo(() => todos.filter((p) => p.id !== original?.id), [todos, original?.id]);
  const ean = eanSeguro(form.codigoCurto);
  const unidade = UNIDADES[form.unidade];

  function mudar<K extends keyof FormProduto>(campo: K, valor: FormProduto[K]) {
    setForm((f) => ({ ...f, [campo]: valor }));
    setErros((er) => {
      if (!(campo in er)) return er;
      const { [campo]: _, ...resto } = er;
      return resto;
    });
  }

  function conferirRepetidos(): Record<string, string> {
    const r: Record<string, string> = {};
    const codigo = Number(form.codigoCurto.trim());
    const dono = outros.find((p) => p.codigoCurto === codigo);
    if (dono) r.codigoCurto = `O código ${codigo} já é do produto "${dono.nome}"${dono.ativo ? '' : ' (desativado)'}`;
    for (const c of form.codigosBarras) {
      const d = outros.find((p) => p.codigosBarras.includes(c));
      if (d) r.codigosBarras = `O código ${c} já é do produto "${d.nome}"`;
    }
    return r;
  }

  async function salvar(ev: FormEvent) {
    ev.preventDefault();
    const encontrados = { ...validarFormulario(form) };
    if (!encontrados.codigoCurto) Object.assign(encontrados, conferirRepetidos());
    if (Object.keys(encontrados).length) {
      setErros(encontrados);
      avisos.erro('Confira os campos marcados');
      return;
    }
    setSalvando(true);
    try {
      if (original) {
        const corpo = corpoAlteracoes(original, form);
        if (Object.keys(corpo).length === 0) {
          avisos.info('Nada mudou');
          navegar('/produtos');
          return;
        }
        const novo = await api<Produto>('PATCH', `/api/produtos/${original.id}`, corpo);
        aoSalvar?.(novo);
        avisos.sucesso('Produto salvo');
      } else {
        const novo = await api<Produto>('POST', '/api/produtos', corpoNovoProduto(form));
        if (await foto.enviarDepoisDeCriar(novo.id)) {
          avisos.sucesso(`Produto cadastrado com o código ${novo.codigoCurto}`);
        } else {
          // O produto já existe: abre a ficha dele para tentar a foto de novo (não cadastra duas vezes).
          avisos.erro(`Produto cadastrado com o código ${novo.codigoCurto}, mas a foto não foi enviada. Tente de novo aqui.`);
          navegar(`/produtos/${novo.id}`);
          return;
        }
      }
      navegar('/produtos');
    } catch (x) {
      if (x instanceof ErroApi && x.status === 400) setErros(errosPorCampo(x.porCampo()));
      if (x instanceof ErroApi && x.status === 409) {
        setErros({
          codigoCurto: 'Código já usado por outro produto (ou código de barras repetido)',
        });
      }
      avisos.erro(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  const opcoesCategoria = (categorias.dados ?? []).map((c) => ({
    valor: c.id,
    rotulo: c.nome,
  }));

  return (
    <>
      <form className={`painel ${e.formPainel}`} onSubmit={salvar} noValidate>
        <section className={e.secaoForm} aria-label="Foto do produto">
          <header className={e.secaoCabecalho}>
            <h2>Foto do produto</h2>
            <p>A mesma foto aparece nos botões do caixa, nas listas e no site.</p>
          </header>
          <div className={e.secaoCampos}>
            <CampoFoto nome={form.nome} foto={foto} novo={!original} />
          </div>
        </section>

        <section className={e.secaoForm} aria-label="Produto">
          <header className={e.secaoCabecalho}>
            <h2>Produto</h2>
            <p>Nome, categoria e como é vendido.</p>
          </header>
          <div className={e.secaoCampos}>
            <Campo
              rotulo="Nome"
              required
              maxLength={120}
              placeholder="Ex.: Morango bandeja"
              value={form.nome}
              erro={erros.nome}
              onChange={(ev) => mudar('nome', ev.target.value)}
              autoFocus={!original}
            />
            <div className={e.categoriaLinha}>
              <Selecao
                rotulo="Categoria"
                vazio={categorias.carregando ? 'Carregando…' : 'Sem categoria'}
                opcoes={opcoesCategoria}
                value={form.categoriaId}
                erro={erros.categoriaId ?? categorias.erro}
                onChange={(ev) => mudar('categoriaId', ev.target.value)}
              />
              <Botao
                variante="secundario"
                icone="mais"
                className={e.botaoAoLadoDoCampo}
                onClick={() => setCriandoCategoria(true)}
              >
                Nova categoria
              </Botao>
            </div>
            <div className={`formulario__linha ${e.linhaTopo}`}>
              <Selecao
                rotulo="Unidade de venda"
                required
                opcoes={OPCOES_UNIDADE}
                value={form.unidade}
                erro={erros.unidade}
                dica={
                  unidade?.fracionavel
                    ? 'Fracionável: vende com gramas (ex.: 1,350 kg)'
                    : 'Não fracionável: só quantidade inteira (1, 2, 3…)'
                }
                onChange={(ev) => {
                  if (ehUnidade(ev.target.value)) mudar('unidade', ev.target.value);
                }}
              />
            </div>
          </div>
        </section>

        <section className={e.secaoForm} aria-label="Preço">
          <header className={e.secaoCabecalho}>
            <h2>Preço</h2>
            <p>Varejo no balcão; atacado para clientes do fiado.</p>
          </header>
          <div className={e.secaoCampos}>
            <div className={`formulario__linha ${e.linhaTopo}`}>
              <CampoDinheiro
                rotulo={`Preço varejo (por ${unidade?.rotulo ?? 'unidade'})`}
                required
                valor={form.precoCentavos}
                aoMudar={(v) => mudar('precoCentavos', v)}
                erro={erros.precoCentavos}
              />
              <CampoDinheiro
                rotulo={`Preço atacado (por ${unidade?.rotulo ?? 'unidade'})`}
                valor={form.precoAtacadoCentavos}
                aoMudar={(v) => mudar('precoAtacadoCentavos', v)}
                erro={erros.precoAtacadoCentavos}
                dica="Deixe vazio se for o mesmo do varejo"
              />
            </div>
          </div>
        </section>

        <section className={e.secaoForm} aria-label="Estoque mínimo">
          <header className={e.secaoCabecalho}>
            <h2>Estoque mínimo</h2>
            <p>Quando o saldo chegar nesse número, o produto aparece em “Repor”.</p>
          </header>
          <div className={e.secaoCampos}>
            <div className={`formulario__linha ${e.linhaTopo}`}>
              <CampoQuantidade
                rotulo="Estoque mínimo"
                unidade={form.unidade}
                valor={form.estoqueMinimoMilesimos}
                aoMudar={(v) => mudar('estoqueMinimoMilesimos', v)}
                erro={erros.estoqueMinimoMilesimos}
                dica="Deixe vazio para não avisar"
              />
            </div>
          </div>
        </section>

        <section className={e.secaoForm} aria-label="Códigos">
          <header className={e.secaoCabecalho}>
            <h2>Códigos</h2>
            <p>Número do livrinho e códigos de barras da embalagem.</p>
          </header>
          <div className={e.secaoCampos}>
            <div className={e.codigoLinha}>
              <Campo
                rotulo="Código do livrinho"
                required
                inputMode="numeric"
                autoComplete="off"
                maxLength={5}
                value={form.codigoCurto}
                erro={erros.codigoCurto}
                dica={`Número curto que se digita no caixa (1 a ${CODIGO_CURTO_MAX})`}
                onChange={(ev) => mudar('codigoCurto', ev.target.value.replace(/\D/g, ''))}
              />
              {ean ? (
                <div className={e.previaBarras}>
                  <CodigoBarras ean={ean} className={e.barras} />
                  Assim sai no livrinho
                </div>
              ) : (
                <span />
              )}
            </div>
            <CodigosFabrica
              codigos={form.codigosBarras}
              aoMudar={(c) => mudar('codigosBarras', c)}
              erro={erros.codigosBarras}
              emUso={(c) => outros.find((p) => p.codigosBarras.includes(c))?.nome ?? null}
            />
          </div>
        </section>

        <section className={e.secaoForm} aria-label="Caixa">
          <header className={e.secaoCabecalho}>
            <h2>Caixa</h2>
            <p>Tecla rápida com a foto, para fruta solta sem código de barras.</p>
          </header>
          <div className={e.secaoCampos}>
            <div className={e.opcaoMarcar}>
              <label className={e.marcar}>
                <input type="checkbox" checked={form.botaoCaixa} onChange={(ev) => mudar('botaoCaixa', ev.target.checked)} />
                Mostrar como botão no caixa
              </label>
              <p className={e.dicaMarcar}>
                {form.botaoCaixa
                  ? `Aparece no grupo "${opcoesCategoria.find((c) => c.valor === form.categoriaId)?.rotulo ?? 'Sem categoria'}" do caixa.`
                  : 'Marque para a operadora tocar no botão em vez de digitar o código.'}
              </p>
            </div>
          </div>
        </section>

        <section className={e.secaoForm} aria-label="Site e situação">
          <header className={e.secaoCabecalho}>
            <h2>Site e situação</h2>
            <p>Loja virtual e se o produto está em uso.</p>
          </header>
          <div className={e.secaoCampos}>
            <label className={e.marcar}>
              <input type="checkbox" checked={form.vendidoOnline} onChange={(ev) => mudar('vendidoOnline', ev.target.checked)} />
              Aparece no site (loja virtual)
            </label>
            {form.vendidoOnline && (
              <AreaTexto
                rotulo="Descrição no site"
                maxLength={1000}
                value={form.descricaoSite}
                erro={erros.descricaoSite}
                placeholder="Ex.: Bandeja com cerca de 250 g, colhido na semana"
                onChange={(ev) => mudar('descricaoSite', ev.target.value)}
              />
            )}
            {original && (
              <div className={e.opcaoMarcar}>
                <label className={e.marcar}>
                  <input type="checkbox" checked={form.ativo} onChange={(ev) => mudar('ativo', ev.target.checked)} />
                  Ativo
                </label>
                <p className={e.dicaMarcar}>
                  {form.ativo
                    ? 'Desmarque para tirar do caixa e do livrinho. Nada é apagado: dá para reativar depois.'
                    : 'Desativado: não aparece no caixa nem no livrinho. O histórico continua guardado.'}
                </p>
              </div>
            )}
          </div>
        </section>

        <div className={e.rodapeForm}>
          <BotaoLink para="/produtos" variante="discreto">
            Cancelar
          </BotaoLink>
          <Botao type="submit" carregando={salvando} disabled={foto.fase !== 'ocioso'}>
            {original ? 'Salvar produto' : 'Cadastrar produto'}
          </Botao>
        </div>
      </form>

      <NovaCategoria
        aberto={criandoCategoria}
        aoFechar={() => setCriandoCategoria(false)}
        aoCriar={(id) => {
          setCriandoCategoria(false);
          categorias.recarregar();
          mudar('categoriaId', id);
        }}
      />
    </>
  );
}
