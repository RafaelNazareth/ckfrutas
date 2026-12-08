import { useId, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { CATEGORIAS_DESPESA, FORMAS_PAGAMENTO_DESPESA, ROTULO_FORMA_DESPESA, type FormaPagamentoDespesa } from '@frutas/dominio';
import { Aviso, Botao, CabecalhoPagina, Campo, CampoDinheiro, Carregando, Modal, Selecao, Tabela, useAvisos } from '../../componentes/index.ts';
import { api, comQuery, ErroApi, mensagemDeErro } from '../../api/cliente.ts';
import { formatarData, formatarDataHora, formatarDinheiro, hojeNaLoja } from '../../formatos.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { periodoDoAtalho, textoPeriodo } from '../relatorios/logica.ts';
import { formVazio, montarDespesa, type FormDespesa } from './logica.ts';
import css from './Despesas.module.css';

/** GET /api/despesas */
interface Despesa {
  id: string;
  data: string;
  descricao: string;
  categoria: string;
  valorCentavos: number;
  formaPagamento: FormaPagamentoDespesa | null;
  usuarioNome: string;
  criadoEm: string;
  estornada: boolean;
  motivoEstorno: string | null;
  estornadaEm: string | null;
  estornadaPor: string | null;
}
interface RespostaDespesas {
  periodo: { de: string; ate: string; dias: number };
  despesas: Despesa[];
  totalCentavos: number;
  porCategoria: { categoria: string; valorCentavos: number }[];
}

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const OPCOES_FORMA = FORMAS_PAGAMENTO_DESPESA.map((f) => ({ valor: f, rotulo: ROTULO_FORMA_DESPESA[f] }));

/** Rota /despesas — despesas da loja (IF-25): lançar, estornar e ver por período. Entra no "Resultado" dos relatórios. */
export function PaginaDespesas() {
  const { pode } = useSessao();
  const podeLancar = pode('despesa.lancar');
  const hoje = hojeNaLoja();
  const [busca, setBusca] = useSearchParams();
  const padrao = periodoDoAtalho('mes', hoje);
  const de = DATA.test(busca.get('de') ?? '') ? busca.get('de')! : padrao.de;
  const ate = DATA.test(busca.get('ate') ?? '') ? busca.get('ate')! : padrao.ate;
  const consulta = useConsulta<RespostaDespesas>(comQuery('/api/despesas', { de, ate }));
  const [lancando, setLancando] = useState(false);
  const [estornando, setEstornando] = useState<Despesa | null>(null);

  function mudarPeriodo(p: { de: string; ate: string }) {
    setBusca(new URLSearchParams(p), { replace: true });
  }

  const d = consulta.dados;
  return (
    <div className={css.pagina}>
      <CabecalhoPagina
        titulo="Despesas"
        subtitulo={<>Gastos da loja de {textoPeriodo({ de, ate })} · entram no resultado dos relatórios</>}
        acoes={
          podeLancar && (
            <Botao icone="mais" onClick={() => setLancando(true)}>
              Lançar despesa
            </Botao>
          )
        }
      />

      <FiltroPeriodo key={`${de}|${ate}`} de={de} ate={ate} hoje={hoje} aoAplicar={mudarPeriodo} />

      {consulta.erro ? (
        <Aviso
          tipo="erro"
          acao={
            <Botao variante="secundario" onClick={consulta.recarregar}>
              Tentar de novo
            </Botao>
          }
        >
          {consulta.erro}
        </Aviso>
      ) : !d ? (
        <Carregando />
      ) : (
        <div className={css.grade}>
          <section className={`painel ${css.principal}`}>
            <div className="painel__cabecalho">
              <h2 className="painel__titulo">Lançamentos</h2>
            </div>
            <Tabela<Despesa>
              linhas={d.despesas}
              chave={(x) => x.id}
              vazio="Nenhuma despesa lançada neste período."
              colunas={[
                { titulo: 'Data', celula: (x) => formatarData(x.data) },
                {
                  titulo: 'Descrição',
                  celula: (x) => (
                    <span className={x.estornada ? css.estornada : undefined}>
                      <strong>{x.descricao}</strong>
                      {x.estornada && (
                        <span className={css.detalhe}>
                          Estornada por {x.estornadaPor} em {formatarDataHora(x.estornadaEm!)}: {x.motivoEstorno}
                        </span>
                      )}
                    </span>
                  ),
                },
                { titulo: 'Categoria', celula: (x) => <span className="selo">{x.categoria}</span>, esconderNoCelular: true },
                { titulo: 'Pago com', celula: (x) => (x.formaPagamento ? ROTULO_FORMA_DESPESA[x.formaPagamento] : '—'), esconderNoCelular: true },
                {
                  titulo: 'Valor',
                  alinhar: 'direita',
                  celula: (x) =>
                    x.estornada ? (
                      <span className="selo selo--alerta">Estornada</span>
                    ) : (
                      <strong className="numero">{formatarDinheiro(x.valorCentavos)}</strong>
                    ),
                },
                ...(podeLancar
                  ? [
                      {
                        titulo: '',
                        alinhar: 'direita' as const,
                        celula: (x: Despesa) =>
                          x.estornada ? null : (
                            <Botao variante="discreto" onClick={() => setEstornando(x)}>
                              Estornar
                            </Botao>
                          ),
                      },
                    ]
                  : []),
              ]}
            />
          </section>

          <section className="painel">
            <div className="painel__cabecalho">
              <h2 className="painel__titulo">Total do período</h2>
            </div>
            <div className="painel__corpo">
              <p className={`${css.total} numero`}>{formatarDinheiro(d.totalCentavos)}</p>
              {d.porCategoria.length === 0 ? (
                <p className="texto-suave">Sem despesas.</p>
              ) : (
                <ul className={css.categorias}>
                  {d.porCategoria.map((c) => (
                    <li key={c.categoria}>
                      <span>{c.categoria}</span>
                      <span className="numero">{formatarDinheiro(c.valorCentavos)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className={css.nota}>Estornadas não entram no total. Nada é apagado: o estorno fica registrado.</p>
            </div>
          </section>
        </div>
      )}

      {lancando && (
        <ModalLancar
          hoje={hoje}
          aoFechar={() => setLancando(false)}
          aoSalvar={() => {
            setLancando(false);
            consulta.recarregar();
          }}
        />
      )}
      {estornando && (
        <ModalEstornar
          despesa={estornando}
          aoFechar={() => setEstornando(null)}
          aoSalvar={() => {
            setEstornando(null);
            consulta.recarregar();
          }}
        />
      )}
    </div>
  );
}

function FiltroPeriodo({ de, ate, hoje, aoAplicar }: { de: string; ate: string; hoje: string; aoAplicar: (p: { de: string; ate: string }) => void }) {
  const [inicio, setInicio] = useState(de);
  const [fim, setFim] = useState(ate);
  const [erro, setErro] = useState<string | null>(null);
  function aplicar(e: FormEvent) {
    e.preventDefault();
    if (!DATA.test(inicio) || !DATA.test(fim)) return setErro('Informe as duas datas.');
    if (inicio > fim) return setErro('A data inicial deve vir antes da final.');
    setErro(null);
    aoAplicar({ de: inicio, ate: fim });
  }
  return (
    <form className={css.filtro} onSubmit={aplicar} noValidate>
      <Campo rotulo="De" type="date" value={inicio} max={hoje} onChange={(e) => setInicio(e.target.value)} />
      <Campo rotulo="Até" type="date" value={fim} max={hoje} onChange={(e) => setFim(e.target.value)} erro={erro} />
      <Botao type="submit" variante="secundario">
        Ver período
      </Botao>
      <Botao type="button" variante="discreto" onClick={() => aoAplicar(periodoDoAtalho('mesPassado', hoje))}>
        Mês passado
      </Botao>
    </form>
  );
}

function ModalLancar({ hoje, aoFechar, aoSalvar }: { hoje: string; aoFechar: () => void; aoSalvar: () => void }) {
  const [form, setForm] = useState<FormDespesa>(() => formVazio(hoje));
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  const avisos = useAvisos();
  const idLista = useId();
  const idForm = useId();

  function mudar(m: Partial<FormDespesa>) {
    setForm((f) => ({ ...f, ...m }));
    setErros((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in m))));
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const r = montarDespesa(form, hoje);
    if ('erros' in r) return setErros(r.erros);
    setSalvando(true);
    try {
      await api('POST', '/api/despesas', r.corpo);
      avisos.sucesso('Despesa lançada');
      aoSalvar();
    } catch (x) {
      if (x instanceof ErroApi) setErros(x.porCampo());
      avisos.erro(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal
      aberto
      titulo="Lançar despesa"
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao type="submit" form={idForm} carregando={salvando}>
            Lançar despesa
          </Botao>
        </>
      }
    >
      <form id={idForm} className="formulario" onSubmit={salvar} noValidate>
        <Campo rotulo="Descrição" value={form.descricao} onChange={(e) => mudar({ descricao: e.target.value })} erro={erros.descricao} maxLength={200} required autoFocus />
        <div className="formulario__linha">
          <Campo
            rotulo="Categoria"
            value={form.categoria}
            onChange={(e) => mudar({ categoria: e.target.value })}
            erro={erros.categoria}
            list={idLista}
            maxLength={60}
            dica="Escolha da lista ou digite outra"
            required
          />
          <datalist id={idLista}>
            {CATEGORIAS_DESPESA.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <CampoDinheiro rotulo="Valor" valor={form.valorCentavos} aoMudar={(v) => mudar({ valorCentavos: v })} erro={erros.valorCentavos} required />
        </div>
        <div className="formulario__linha">
          <Campo rotulo="Data" type="date" value={form.data} max={hoje} onChange={(e) => mudar({ data: e.target.value })} erro={erros.data} required />
          <Selecao
            rotulo="Pago com"
            value={form.formaPagamento}
            onChange={(e) => mudar({ formaPagamento: e.target.value as FormaPagamentoDespesa })}
            opcoes={OPCOES_FORMA}
            vazio="Escolha…"
            erro={erros.formaPagamento}
            required
          />
        </div>
      </form>
    </Modal>
  );
}

function ModalEstornar({ despesa, aoFechar, aoSalvar }: { despesa: Despesa; aoFechar: () => void; aoSalvar: () => void }) {
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const avisos = useAvisos();

  async function estornar() {
    if (motivo.trim().length < 3) return setErro('Diga o motivo do estorno');
    setSalvando(true);
    try {
      await api('POST', `/api/despesas/${despesa.id}/estornar`, { motivo: motivo.trim() });
      avisos.sucesso('Despesa estornada');
      aoSalvar();
    } catch (x) {
      avisos.erro(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal
      aberto
      titulo="Estornar despesa?"
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao variante="perigo" onClick={() => void estornar()} carregando={salvando}>
            Estornar despesa
          </Botao>
        </>
      }
    >
      <p>
        <strong>{despesa.descricao}</strong> · {formatarData(despesa.data)} · {formatarDinheiro(despesa.valorCentavos)}
      </p>
      <p className="texto-suave">O lançamento continua registrado, marcado como estornado, e sai do total.</p>
      <Campo rotulo="Motivo" value={motivo} onChange={(e) => (setMotivo(e.target.value), setErro(null))} erro={erro} maxLength={300} autoFocus />
    </Modal>
  );
}
