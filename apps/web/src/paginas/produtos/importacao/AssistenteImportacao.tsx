/**
 * Assistente de importação por planilha (doc 23). Usado por Produtos e por Clientes.
 *   1. baixar a planilha modelo  2. escolher/arrastar o arquivo  3. prévia (nada é gravado)  4. importar com progresso.
 * Quem usa passa `analisar` (busca o que já existe e chama o domínio) e `enviar` (grava UMA linha pelas rotas de sempre).
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { decodificarArquivoTexto, type Previa } from '@frutas/dominio';
import { mensagemDeErro } from '../../../api/cliente.ts';
import { Aviso, Botao, BotaoLink, CabecalhoPagina, Carregando, Icone, Tabela, type Coluna } from '../../../componentes/index.ts';
import { Segmento } from '../../fiado/CampoQuando.tsx';
import {
  assinaturaPrevia,
  enviarEmSequencia,
  itensParaEnviar,
  nomeArquivoCorrecao,
  planilhaDeCorrecao,
  resumoEnvio,
  resumoPrevia,
  type ItemImportavel,
  type NomesResumo,
  type ResultadoEnvio,
} from './logica.ts';
import css from './Importacao.module.css';

export interface ColunaModelo {
  nome: string;
  obrigatoria?: boolean;
  explicacao: ReactNode;
}

export interface PropsAssistente<I extends ItemImportavel> {
  titulo: string;
  subtitulo: string;
  voltarPara: string;
  modelo: { arquivo: string; gerar: () => string; colunas: ColunaModelo[]; dica?: ReactNode };
  /** Controles extras no passo 2 (ex.: data padrão do saldo). Mudar o que `analisar` usa refaz a prévia. */
  opcoes?: ReactNode;
  /** Busca o que já existe no sistema e monta a prévia. Precisa ser estável (useCallback). */
  analisar: (texto: string) => Promise<Previa<I>>;
  nomes: NomesResumo & { item: string; rotuloAtualizar: string };
  /** Coluna extra da prévia (ex.: preço). */
  colunaExtra?: Coluna<I>;
  /** Texto abaixo do resumo da prévia (ex.: total de saldo). */
  extraPrevia?: (p: Previa<I>) => ReactNode;
  /** Grava UMA linha. Devolve o que foi feito ("Criado") ou { ignorado }. Erro = falhou (as outras continuam). */
  enviar: (item: I) => Promise<string | { ignorado: string }>;
  /** Chamado antes do envio (ex.: limpar cache de categorias). */
  antesDeEnviar?: () => void;
  destino: { para: string; texto: string };
}

type Fase = 'escolher' | 'lendo' | 'previa' | 'enviando' | 'concluido';
type Filtro = 'todos' | 'CRIAR' | 'ATUALIZAR' | 'IGUAL' | 'ERRO' | 'aviso';

const LIMITE_BYTES = 5 * 1024 * 1024;
const LINHAS_POR_VEZ = 200;

function baixar(nome: string, conteudo: string): void {
  const url = URL.createObjectURL(new Blob([conteudo], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AssistenteImportacao<I extends ItemImportavel>(p: PropsAssistente<I>) {
  const { analisar } = p;
  const [fase, setFase] = useState<Fase>('escolher');
  const [arquivo, setArquivo] = useState<{ nome: string; texto: string } | null>(null);
  const [erroArquivo, setErroArquivo] = useState<string | null>(null);
  const [previa, setPrevia] = useState<Previa<I> | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [mostrar, setMostrar] = useState(LINHAS_POR_VEZ);
  const [progresso, setProgresso] = useState({ feitos: 0, total: 0 });
  const [resultados, setResultados] = useState<ResultadoEnvio[]>([]);
  const [arrastando, setArrastando] = useState(false);
  const entrada = useRef<HTMLInputElement>(null);
  const topoPrevia = useRef<HTMLHeadingElement>(null);
  const idEntrada = useId();
  const idDica = useId();
  const faseAtual = useRef(fase);
  faseAtual.current = fase;

  // Analisa (de novo) quando o arquivo ou a função de análise mudam (ex.: trocou a data padrão do saldo).
  useEffect(() => {
    if (!arquivo || faseAtual.current === 'enviando' || faseAtual.current === 'concluido') return;
    let vivo = true;
    setFase((f) => (f === 'previa' ? f : 'lendo'));
    analisar(arquivo.texto)
      .then((r) => {
        if (!vivo) return;
        setPrevia(r);
        setFase('previa');
      })
      .catch((e: unknown) => {
        if (!vivo) return;
        setErroArquivo(`Não deu para conferir a planilha com o cadastro (${mensagemDeErro(e)}). Confira a conexão e escolha o arquivo de novo.`);
        setArquivo(null);
        setFase('escolher');
      });
    return () => {
      vivo = false;
    };
  }, [arquivo, analisar]);

  // Leva o foco para a prévia quando ela aparece (leitor de tela e celular).
  useEffect(() => {
    if (fase === 'previa' || fase === 'concluido') topoPrevia.current?.focus();
  }, [fase]);

  // Não deixa fechar a aba no meio do envio.
  useEffect(() => {
    if (fase !== 'enviando') return;
    const segurar = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', segurar);
    return () => window.removeEventListener('beforeunload', segurar);
  }, [fase]);

  async function escolher(f: File | undefined) {
    if (!f) return;
    setErroArquivo(null);
    setAviso(null);
    setResultados([]);
    setFiltro('todos');
    setMostrar(LINHAS_POR_VEZ);
    if (f.size > LIMITE_BYTES) {
      setErroArquivo('O arquivo passa de 5 MB. Confira se escolheu a planilha certa ou divida em arquivos menores.');
      return;
    }
    try {
      const { texto } = decodificarArquivoTexto(new Uint8Array(await f.arrayBuffer()));
      setPrevia(null);
      setArquivo({ nome: f.name, texto });
    } catch (e) {
      setErroArquivo(mensagemDeErro(e));
    } finally {
      if (entrada.current) entrada.current.value = '';
    }
  }

  function soltar(e: DragEvent) {
    e.preventDefault();
    setArrastando(false);
    void escolher(e.dataTransfer.files[0]);
  }

  const recomecar = useCallback(() => {
    setArquivo(null);
    setPrevia(null);
    setResultados([]);
    setAviso(null);
    setErroArquivo(null);
    setFase('escolher');
  }, []);

  async function importar() {
    if (!arquivo || !previa) return;
    setAviso(null);
    setFase('enviando');
    // Confere de novo com o sistema agora (outra pessoa pode ter mexido desde a prévia).
    let atual: Previa<I>;
    try {
      atual = await analisar(arquivo.texto);
    } catch (e) {
      setAviso(mensagemDeErro(e));
      setFase('previa');
      return;
    }
    if (assinaturaPrevia(atual.itens) !== assinaturaPrevia(previa.itens)) {
      setPrevia(atual);
      setAviso('O cadastro mudou desde a prévia (alguém pode ter importado ou cadastrado algo). A prévia foi atualizada: confira e importe de novo.');
      setFase('previa');
      return;
    }
    p.antesDeEnviar?.();
    const r = await enviarEmSequencia(itensParaEnviar(atual.itens), p.enviar, (feitos, total) => setProgresso({ feitos, total }), mensagemDeErro);
    setResultados(r);
    setFase('concluido');
  }

  const itensFiltrados = useMemo(() => {
    const itens = previa?.itens ?? [];
    if (filtro === 'todos') return itens;
    if (filtro === 'aviso') return itens.filter((i) => i.nivel === 'aviso');
    return itens.filter((i) => i.acao === filtro);
  }, [previa, filtro]);

  const colunas: Coluna<I>[] = [
    { titulo: 'Linha', celula: (i) => <span className={`numero ${css.linha}`}>{i.linha}</span> },
    { titulo: 'Situação', celula: (i) => <SeloAcao item={i} rotuloAtualizar={p.nomes.rotuloAtualizar} /> },
    { titulo: p.nomes.item, celula: (i) => <strong className={css.nome}>{i.nome || <span className="texto-suave">(sem nome)</span>}</strong> },
    ...(p.colunaExtra ? [p.colunaExtra] : []),
    { titulo: 'Detalhes', celula: (i) => <Detalhes item={i} /> },
  ];

  const enviaveis = previa ? itensParaEnviar(previa.itens).length : 0;
  const motivosPrevia = useMemo(
    () => new Map((previa?.itens ?? []).filter((i) => i.acao === 'ERRO').map((i) => [i.linha, i.erros.join(' · ')])),
    [previa],
  );
  const falhas = resultados.filter((r) => r.situacao === 'falhou');
  const fim = resumoEnvio(resultados);

  return (
    <section className={css.pagina}>
      <CabecalhoPagina titulo={p.titulo} subtitulo={p.subtitulo} voltarPara={p.voltarPara} />

      <ol className={css.passos} aria-label="Passos da importação">
        {['Baixar o modelo', 'Escolher o arquivo', 'Conferir a prévia', 'Importar'].map((t, n) => {
          const atual = fase === 'escolher' || fase === 'lendo' ? 1 : fase === 'previa' ? 2 : fase === 'enviando' ? 3 : 4;
          return (
            <li key={t} className={n < atual ? css.passoFeito : n === atual ? css.passoAtual : undefined} aria-current={n === atual ? 'step' : undefined}>
              <span className={css.passoNumero}>{n < atual ? <Icone nome="certo" tamanho={16} /> : n + 1}</span>
              {t}
            </li>
          );
        })}
      </ol>

      {(fase === 'escolher' || fase === 'lendo') && (
        <div className={css.grade}>
          <section className="painel" aria-labelledby={`${idEntrada}-m`}>
            <div className="painel__cabecalho">
              <h2 className="painel__titulo" id={`${idEntrada}-m`}>
                1. Baixe a planilha modelo
              </h2>
            </div>
            <div className={`painel__corpo ${css.corpo}`}>
              <Botao variante="secundario" icone="lista" onClick={() => baixar(p.modelo.arquivo, p.modelo.gerar())}>
                Baixar planilha modelo
              </Botao>
              <ol className={css.instrucoes}>
                <li>Abra o arquivo no Excel ou no Google Planilhas.</li>
                <li>Apague as linhas de exemplo e preencha uma linha para cada {p.nomes.item.toLowerCase()}. Não mude a primeira linha (os títulos).</li>
                <li>
                  Salve como <strong>CSV</strong>: no Excel, <em>Arquivo › Salvar como › “CSV (separado por vírgulas)”</em>; no Google Planilhas,{' '}
                  <em>Arquivo › Fazer download › “Valores separados por vírgula (.csv)”</em>.
                </li>
              </ol>
              <details className={css.colunas}>
                <summary>O que vai em cada coluna</summary>
                <dl>
                  {p.modelo.colunas.map((c) => (
                    <div key={c.nome}>
                      <dt>
                        {c.nome}
                        {c.obrigatoria && <span className={css.obrigatoria}> (obrigatória)</span>}
                      </dt>
                      <dd>{c.explicacao}</dd>
                    </div>
                  ))}
                </dl>
                {p.modelo.dica && <p className={css.dica}>{p.modelo.dica}</p>}
              </details>
            </div>
          </section>

          <section className="painel" aria-labelledby={`${idEntrada}-a`}>
            <div className="painel__cabecalho">
              <h2 className="painel__titulo" id={`${idEntrada}-a`}>
                2. Escolha o arquivo
              </h2>
            </div>
            <div className={`painel__corpo ${css.corpo}`}>
              {p.opcoes}
              {erroArquivo && <Aviso tipo="erro">{erroArquivo}</Aviso>}
              {fase === 'lendo' ? (
                <Carregando texto="Lendo a planilha e conferindo com o cadastro…" />
              ) : (
                <label
                  htmlFor={idEntrada}
                  className={`${css.soltar}${arrastando ? ` ${css.soltarAtivo}` : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setArrastando(true);
                  }}
                  onDragLeave={() => setArrastando(false)}
                  onDrop={soltar}
                >
                  <Icone nome="nuvem" tamanho={32} />
                  <span className={css.soltarTitulo}>
                    <span className={css.textoMouse}>Arraste o arquivo .csv para cá</span>
                    <span className={css.textoToque}>Escolha o arquivo .csv</span>
                  </span>
                  <span className="texto-suave" id={idDica}>
                    <span className={css.textoMouse}>ou clique no botão para procurar no computador</span>
                    <span className={css.textoToque}>salvo no celular, no Drive ou recebido no WhatsApp</span>
                  </span>
                  <span className={`botao botao--primario ${css.soltarBotao}`} aria-hidden="true">
                    Escolher arquivo
                  </span>
                  <input
                    ref={entrada}
                    id={idEntrada}
                    className={css.entradaArquivo}
                    type="file"
                    accept=".csv,.txt,text/csv,text/plain"
                    aria-describedby={idDica}
                    onChange={(e) => void escolher(e.target.files?.[0])}
                  />
                </label>
              )}
              <p className={css.dica}>Nada é gravado neste passo: primeiro você confere a prévia.</p>
            </div>
          </section>
        </div>
      )}

      {fase === 'previa' && previa && arquivo && (
        <section className="painel" aria-labelledby={`${idEntrada}-p`}>
          <div className="painel__cabecalho">
            <h2 className="painel__titulo" id={`${idEntrada}-p`} ref={topoPrevia} tabIndex={-1}>
              3. Confira antes de importar
            </h2>
            <span className="texto-suave">{arquivo.nome}</span>
          </div>
          <div className={`painel__corpo ${css.corpo}`}>
            {aviso && <Aviso tipo="info">{aviso}</Aviso>}
            {previa.erroGeral ? (
              <Aviso tipo="erro">{previa.erroGeral}</Aviso>
            ) : (
              <>
                <p className={css.resumo} role="status">
                  {resumoPrevia(previa.totais, p.nomes)}.
                  {previa.totais.aviso > 0 && ` ${previa.totais.aviso} com aviso para conferir.`}
                </p>
                {p.extraPrevia?.(previa)}
                <div className={css.indicadores}>
                  <Indicador valor={previa.totais.criar} rotulo={p.nomes.criar[1]} />
                  <Indicador valor={previa.totais.atualizar} rotulo={p.nomes.atualizar[1]} />
                  <Indicador valor={previa.totais.igual} rotulo="Já iguais (nada muda)" />
                  <Indicador valor={previa.totais.erro} rotulo="Com erro (não entram)" tom={previa.totais.erro ? 'perigo' : undefined} />
                </div>
                {previa.colunasIgnoradas.length > 0 && (
                  <p className={css.dica}>
                    Colunas ignoradas (o sistema não usa): {previa.colunasIgnoradas.map((c) => `“${c}”`).join(', ')}.
                  </p>
                )}
                {previa.totais.erro > 0 && (
                  <Aviso
                    tipo="erro"
                    acao={
                      <Botao variante="secundario" onClick={() => baixar(nomeArquivoCorrecao(arquivo.nome), planilhaDeCorrecao(arquivo.texto, motivosPrevia))}>
                        Baixar linhas com erro
                      </Botao>
                    }
                  >
                    As linhas com erro não serão importadas. Você pode importar o resto agora e depois corrigir e enviar só essas linhas.
                  </Aviso>
                )}
              </>
            )}
          </div>

          {!previa.erroGeral && (
            <>
              <div className={css.filtros} role="group" aria-label="Mostrar linhas">
                {(
                  [
                    ['todos', 'Todas', previa.itens.length],
                    ['CRIAR', 'Novos', previa.totais.criar],
                    ['ATUALIZAR', p.nomes.rotuloAtualizar, previa.totais.atualizar],
                    ['IGUAL', 'Já iguais', previa.totais.igual],
                    ['ERRO', 'Com erro', previa.totais.erro],
                    ['aviso', 'Com aviso', previa.totais.aviso],
                  ] as const
                )
                  .filter(([v, , n]) => v === 'todos' || n > 0)
                  .map(([v, r, n]) => (
                    <Segmento
                      key={v}
                      ativo={filtro === v}
                      onClick={() => {
                        setFiltro(v);
                        setMostrar(LINHAS_POR_VEZ);
                      }}
                    >
                      {r} ({n})
                    </Segmento>
                  ))}
              </div>
              <Tabela colunas={colunas} linhas={itensFiltrados.slice(0, mostrar)} chave={(i) => String(i.linha)} vazio="Nenhuma linha neste filtro." />
              {itensFiltrados.length > mostrar && (
                <div className={css.mais}>
                  <Botao variante="secundario" onClick={() => setMostrar((m) => m + LINHAS_POR_VEZ * 5)}>
                    Mostrar mais ({itensFiltrados.length - mostrar} restantes)
                  </Botao>
                </div>
              )}
            </>
          )}

          <div className={css.rodape}>
            <Botao variante="discreto" onClick={recomecar}>
              Escolher outro arquivo
            </Botao>
            {!previa.erroGeral && (
              <Botao tamanho="grande" icone="certo" disabled={enviaveis === 0} onClick={() => void importar()}>
                {enviaveis === 0 ? 'Nada para importar' : `Importar ${enviaveis} ${enviaveis === 1 ? 'linha' : 'linhas'}`}
              </Botao>
            )}
          </div>
        </section>
      )}

      {fase === 'enviando' && (
        <section className="painel" aria-labelledby={`${idEntrada}-e`}>
          <div className="painel__cabecalho">
            <h2 className="painel__titulo" id={`${idEntrada}-e`}>
              4. Importando…
            </h2>
          </div>
          <div className={`painel__corpo ${css.corpo}`}>
            {progresso.total === 0 ? (
              <Carregando texto="Conferindo com o cadastro…" />
            ) : (
              <>
                <progress className={css.barra} value={progresso.feitos} max={progresso.total} aria-label="Progresso da importação" />
                <p className={css.resumo} aria-live="polite">
                  {progresso.feitos} de {progresso.total} linhas enviadas
                </p>
              </>
            )}
            <p className={css.dica}>Não feche esta tela até terminar.</p>
          </div>
        </section>
      )}

      {fase === 'concluido' && arquivo && (
        <section className="painel" aria-labelledby={`${idEntrada}-c`}>
          <div className="painel__cabecalho">
            <h2 className="painel__titulo" id={`${idEntrada}-c`} ref={topoPrevia} tabIndex={-1}>
              Importação concluída
            </h2>
            <span className="texto-suave">{arquivo.nome}</span>
          </div>
          <div className={`painel__corpo ${css.corpo}`}>
            <Aviso tipo={fim.falhas ? 'erro' : 'sucesso'}>
              {fim.feitos} {fim.feitos === 1 ? 'linha importada' : 'linhas importadas'}
              {fim.ignorados > 0 && `, ${fim.ignorados} sem mudança`}
              {fim.falhas > 0 ? ` e ${fim.falhas} ${fim.falhas === 1 ? 'falhou' : 'falharam'}.` : '.'}
              {(previa?.totais.erro ?? 0) > 0 && ` ${previa?.totais.erro} ${previa?.totais.erro === 1 ? 'linha tinha' : 'linhas tinham'} erro na prévia e não foram enviadas.`}
            </Aviso>
            {(falhas.length > 0 || (previa?.totais.erro ?? 0) > 0) && (
              <div className={css.corrigir}>
                <p>
                  Baixe só as linhas que ficaram de fora, corrija e envie de novo: o que já foi importado <strong>não é duplicado</strong>.
                </p>
                <Botao
                  variante="secundario"
                  onClick={() =>
                    baixar(
                      nomeArquivoCorrecao(arquivo.nome),
                      planilhaDeCorrecao(arquivo.texto, new Map([...motivosPrevia, ...falhas.map((f) => [f.linha, f.mensagem] as const)])),
                    )
                  }
                >
                  Baixar linhas para corrigir
                </Botao>
              </div>
            )}
          </div>
          {resultados.length > 0 && (
            <Tabela
              linhas={[...falhas, ...resultados.filter((r) => r.situacao !== 'falhou')]}
              chave={(r) => String(r.linha)}
              colunas={[
                { titulo: 'Linha', celula: (r) => <span className={`numero ${css.linha}`}>{r.linha}</span> },
                {
                  titulo: 'Resultado',
                  celula: (r) => (
                    <span className={`selo ${r.situacao === 'falhou' ? 'selo--perigo' : r.situacao === 'feito' ? 'selo--ok' : ''}`}>
                      {r.situacao === 'falhou' ? 'Falhou' : r.situacao === 'feito' ? 'Feito' : 'Sem mudança'}
                    </span>
                  ),
                },
                { titulo: p.nomes.item, celula: (r) => <strong className={css.nome}>{r.nome}</strong> },
                { titulo: 'Detalhes', celula: (r) => <span className={r.situacao === 'falhou' ? css.erro : undefined}>{r.mensagem}</span> },
              ]}
            />
          )}
          <div className={css.rodape}>
            <Botao variante="discreto" onClick={recomecar}>
              Importar outra planilha
            </Botao>
            <BotaoLink para={p.destino.para}>{p.destino.texto}</BotaoLink>
          </div>
        </section>
      )}
    </section>
  );
}

function Indicador({ valor, rotulo, tom }: { valor: number; rotulo: string; tom?: 'perigo' | undefined }) {
  return (
    <div className={`${css.indicador}${tom === 'perigo' ? ` ${css.indicadorPerigo}` : ''}`}>
      <span className={css.indicadorValor}>{valor}</span>
      <span className={css.indicadorRotulo}>{rotulo.charAt(0).toUpperCase() + rotulo.slice(1)}</span>
    </div>
  );
}

function SeloAcao({ item, rotuloAtualizar }: { item: ItemImportavel; rotuloAtualizar: string }) {
  const [classe, texto] =
    item.acao === 'CRIAR'
      ? ['selo--ok', 'Novo']
      : item.acao === 'ATUALIZAR'
        ? ['selo--uva', rotuloAtualizar]
        : item.acao === 'IGUAL'
          ? ['', 'Já está igual']
          : ['selo--perigo', 'Erro'];
  return (
    <span className={css.situacao}>
      <span className={`selo ${classe}`}>{texto}</span>
      {item.nivel === 'aviso' && <span className="selo selo--alerta">Confira</span>}
    </span>
  );
}

function Detalhes({ item }: { item: ItemImportavel }) {
  if (!item.erros.length && !item.avisos.length && !item.mudancas.length) {
    return <span className="texto-suave">{item.acao === 'IGUAL' ? 'Nada muda' : '—'}</span>;
  }
  return (
    <ul className={css.detalhes}>
      {item.erros.map((t) => (
        <li key={t} className={css.erro}>
          {t}
        </li>
      ))}
      {item.mudancas.map((t) => (
        <li key={t}>{t}</li>
      ))}
      {item.avisos.map((t) => (
        <li key={t} className={css.aviso}>
          {t}
        </li>
      ))}
    </ul>
  );
}
