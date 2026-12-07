import { useMemo, useState, type FormEvent } from 'react';
import { api, ErroApi, mensagemDeErro } from '../../api/cliente.ts';
import type { Lancamento } from '../../api/tipos.ts';
import { Botao, Campo, CampoDinheiro, Modal, Tabela, useAvisos } from '../../componentes/index.ts';
import { formatarData, formatarDataHora, formatarDinheiro } from '../../formatos.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { NOME_TIPO, restanteEstornavel, rotuloForma, tipoDeEstorno, valorComSinal } from '../fiado/logica.ts';
import css from '../fiado/fiado.module.css';

/** Cor do selo de cada tipo de lançamento (só apresentação). */
const SELO_TIPO: Partial<Record<Lancamento['tipo'], string>> = {
  PAGAMENTO: 'selo--ok',
  SALDO_INICIAL: 'selo--uva',
  ESTORNO_PAGAMENTO: 'selo--alerta',
  ESTORNO_DEBITO: 'selo--alerta',
};

export interface PropsHistorico {
  clienteId: string;
  lancamentos: readonly Lancamento[];
  aoMudar: () => void;
}

/** Todos os lançamentos do cliente (mais novo primeiro), com estorno para quem pode. Nada se apaga. */
export function Historico({ clienteId, lancamentos, aoMudar }: PropsHistorico) {
  const { pode } = useSessao();
  const podeEstornar = pode('fiado.estornar');
  const [estornando, setEstornando] = useState<Lancamento | null>(null);

  const porId = useMemo(() => new Map(lancamentos.map((l) => [l.id, l])), [lancamentos]);
  const linhas = useMemo(() => [...lancamentos].reverse(), [lancamentos]);

  return (
    <section className={`painel ${css.painelLista}`}>
      <div className="painel__cabecalho">
        <h2 className="painel__titulo">Todos os lançamentos</h2>
        <span className={css.contagem}>
          {lancamentos.length} {lancamentos.length === 1 ? 'lançamento' : 'lançamentos'}
        </span>
      </div>
      <Tabela
        linhas={linhas}
        chave={(l) => l.id}
        vazio="Nenhum lançamento ainda."
        colunas={[
          { titulo: 'Data', celula: (l) => <span className="numero">{formatarDataHora(l.ocorridoEm)}</span> },
          {
            titulo: 'Lançamento',
            celula: (l) => {
              const restante = restanteEstornavel(l, lancamentos);
              const estornadoTodo = tipoDeEstorno(l.tipo) !== null && restante === 0;
              const original = l.estornaId ? porId.get(l.estornaId) : undefined;
              return (
                <span className={css.lancamento}>
                  <span className={`selo ${SELO_TIPO[l.tipo] ?? ''}${estornadoTodo ? ` ${css.riscado}` : ''}`}>{NOME_TIPO[l.tipo]}</span>
                  <span>
                    {[l.formaPagamento && rotuloForma(l.formaPagamento), l.descricao].filter(Boolean).join(' · ')}
                    {original && (
                      <span className="texto-suave">
                        {' '}
                        (de {NOME_TIPO[original.tipo].toLowerCase()} de {formatarData(original.ocorridoEm)})
                      </span>
                    )}
                  </span>
                  {estornadoTodo && <span className="selo">Estornado</span>}
                </span>
              );
            },
          },
          { titulo: 'Por', celula: (l) => <span className="texto-suave">{l.usuarioNome}</span>, esconderNoCelular: true },
          {
            titulo: 'Valor',
            alinhar: 'direita',
            celula: (l) => {
              const v = valorComSinal(l);
              return (
                <span className={`numero ${v < 0 ? 'texto-ok' : ''}`}>
                  {v < 0 ? '− ' : '+ '}
                  {formatarDinheiro(Math.abs(v))}
                </span>
              );
            },
          },
          ...(podeEstornar
            ? [
                {
                  titulo: 'Ação',
                  alinhar: 'direita' as const,
                  celula: (l: Lancamento) =>
                    restanteEstornavel(l, lancamentos) > 0 ? (
                      <Botao variante="discreto" onClick={() => setEstornando(l)}>
                        Estornar
                      </Botao>
                    ) : null,
                },
              ]
            : []),
        ]}
      />
      {estornando && (
        <ModalEstorno
          clienteId={clienteId}
          lancamento={estornando}
          restante={restanteEstornavel(estornando, lancamentos)}
          aoFechar={() => setEstornando(null)}
          aoEstornar={() => {
            setEstornando(null);
            aoMudar();
          }}
        />
      )}
    </section>
  );
}

function ModalEstorno({
  clienteId,
  lancamento,
  restante,
  aoFechar,
  aoEstornar,
}: {
  clienteId: string;
  lancamento: Lancamento;
  restante: number;
  aoFechar: () => void;
  aoEstornar: () => void;
}) {
  const avisos = useAvisos();
  const [valor, setValor] = useState<number | null>(restante);
  const [motivo, setMotivo] = useState('');
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  const tipo = tipoDeEstorno(lancamento.tipo);
  const ehPagamento = lancamento.tipo === 'PAGAMENTO';

  async function confirmar(e?: FormEvent) {
    e?.preventDefault();
    const novos: Record<string, string> = {};
    if (valor === null || valor <= 0) novos.valorCentavos = 'Informe o valor do estorno';
    else if (valor > restante) novos.valorCentavos = `No máximo ${formatarDinheiro(restante)}`;
    if (!motivo.trim()) novos.descricao = 'Diga o motivo (ex.: lançado em dobro)';
    setErros(novos);
    if (Object.keys(novos).length || !tipo || valor === null) return;
    setSalvando(true);
    try {
      await api('POST', `/api/clientes/${clienteId}/lancamentos`, {
        tipo,
        valorCentavos: valor,
        estornaId: lancamento.id,
        descricao: `Motivo: ${motivo.trim()}`,
      });
      avisos.sucesso('Lançamento estornado');
      aoEstornar();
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
      titulo={ehPagamento ? 'Estornar pagamento?' : 'Estornar lançamento?'}
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="discreto" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao variante="perigo" carregando={salvando} onClick={() => void confirmar()}>
            Estornar
          </Botao>
        </>
      }
    >
      <form className="formulario" onSubmit={confirmar} noValidate>
        <p>
          {NOME_TIPO[lancamento.tipo]} de <strong className="numero">{formatarDinheiro(lancamento.valor)}</strong> em {formatarDataHora(lancamento.ocorridoEm)}
          {lancamento.descricao && ` · ${lancamento.descricao}`}.
          <br />
          <span className="texto-suave">
            O lançamento não é apagado: entra um estorno que {ehPagamento ? 'volta a dívida' : 'tira o valor da dívida'}.
          </span>
        </p>
        <CampoDinheiro rotulo="Valor do estorno" valor={valor} aoMudar={setValor} erro={erros.valorCentavos} dica={`Até ${formatarDinheiro(restante)}`} />
        <Campo rotulo="Motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} erro={erros.descricao} required maxLength={400} autoFocus />
      </form>
    </Modal>
  );
}
