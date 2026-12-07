import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Aviso, Botao, Campo, CampoDinheiro, Modal } from '../../componentes/index.ts';
import { formatarDataHora, formatarDinheiro } from '../../formatos.ts';
import { NOME_EMPRESA } from '../../marca.ts';
import { plural } from './fechamento.ts';
import {
  ROTULO_MOVIMENTO,
  linhasConferencia,
  linhasGaveta,
  situacaoDiferenca,
  type SessaoCaixa,
  type SituacaoGaveta,
} from './movimentosCaixa.ts';
import { imprimirFechamentoDireto } from './impressora/servico.ts';
import type { DadosFechamento } from './useSessaoCaixa.ts';
import css from './MovimentosCaixa.module.css';

export interface PropsJanelaFecharCaixa {
  /**
   * Sessão aberta (`useSessaoCaixa().sessao`). Depois do fechamento o hook passa a devolver null; a janela guarda
   * a última sessão recebida, então pode continuar montada mostrando o resultado.
   */
  sessao: SessaoCaixa | null;
  /** Vendas deste caixa ainda não enviadas (`useCaixa().pendentes.length`): o resumo não as inclui. */
  pendentes: number;
  /** `useSessaoCaixa().fechar` */
  fechar: (f: DadosFechamento) => Promise<SessaoCaixa>;
  /** `useSessaoCaixa().recarregar`: chamado ao abrir a janela para trazer as vendas mais recentes. */
  recarregar?: () => Promise<void>;
  /** Saiu SEM fechar o caixa (Cancelar, X ou Esc antes de confirmar). */
  aoFechar: () => void;
  /** Caixa fechado; chamado quando a pessoa sai da tela de resultado ("Concluir", X ou Esc). */
  aoFecharCaixa: (sessaoFechada: SessaoCaixa) => void;
}

const CLASSE_IMPRESSAO = 'imprimindo-fechamento-caixa';

const CLASSE_DIFERENCA: Record<SituacaoGaveta, string> = {
  CONFERE: css.diferencaConfere!,
  SOBRA: css.diferencaSobra!,
  FALTA: css.diferencaFalta!,
};

/** Imprime só a folha do fechamento (ver @media print em MovimentosCaixa.module.css). */
function imprimirFolha() {
  const corpo = document.body;
  corpo.classList.add(CLASSE_IMPRESSAO);
  const limpar = () => {
    corpo.classList.remove(CLASSE_IMPRESSAO);
    window.removeEventListener('afterprint', limpar);
  };
  window.addEventListener('afterprint', limpar);
  window.print();
}

/**
 * Fechamento do caixa: mostra a conta da gaveta (fundo + vendas em dinheiro + suprimentos − sangrias = esperado),
 * pede o dinheiro contado e mostra a diferença ao vivo. Pix/cartão/fiado aparecem só para conferir as maquininhas.
 * PROVISÓRIO (doc 19 item 4): a diferença não bloqueia o fechamento; fica registrada.
 */
export function JanelaFecharCaixa({ sessao, pendentes, fechar, recarregar, aoFechar, aoFecharCaixa }: PropsJanelaFecharCaixa) {
  const ultima = useRef(sessao);
  if (sessao) ultima.current = sessao;
  const atual = ultima.current;

  const [contado, setContado] = useState<number | null>(null);
  const [observacao, setObservacao] = useState('');
  const [erroContado, setErroContado] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [fechada, setFechada] = useState<SessaoCaixa | null>(null);

  useEffect(() => {
    void recarregar?.();
    // só ao abrir a janela
  }, []);

  if (!atual) return null; // sem sessão aberta não há o que fechar

  const mostrada = fechada ?? atual;
  const esperado = fechada?.esperadoCentavos ?? atual.resumo.gaveta.esperadoCentavos;
  const diferenca = situacaoDiferenca(fechada?.contadoCentavos ?? contado, esperado);
  const gaveta = linhasGaveta({ ...mostrada.resumo.gaveta, esperadoCentavos: esperado });
  const conferencia = linhasConferencia(mostrada.resumo);

  async function confirmar(e: FormEvent) {
    e.preventDefault();
    if (enviando) return;
    if (contado === null) {
      setErroContado('Digite quanto dinheiro tem na gaveta. Se não tiver nada, digite 0.');
      return;
    }
    setEnviando(true);
    setErro(null);
    try {
      setFechada(await fechar({ contadoCentavos: contado, observacao }));
    } catch (err) {
      setErro(err instanceof Error ? err.message : String(err));
    } finally {
      setEnviando(false);
    }
  }

  const sair = () => (fechada ? aoFecharCaixa(fechada) : aoFechar());

  /** Elgin i9 direto na porta (ESC/POS) ou pelo Windows (folha HTML). Doc 26. */
  async function imprimirResumo(s: SessaoCaixa) {
    setErro(null);
    try {
      if ((await imprimirFechamentoDireto(s)) === 'NAVEGADOR') imprimirFolha();
    } catch (e) {
      setErro(`Impressora: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return (
    <Modal
      aberto
      titulo={fechada ? 'Caixa fechado' : 'Fechar caixa'}
      aoFechar={sair}
      rodape={
        fechada ? (
          <>
            <Botao variante="secundario" onClick={() => void imprimirResumo(fechada)}>
              Imprimir resumo
            </Botao>
            <Botao onClick={sair}>Concluir</Botao>
          </>
        ) : (
          <>
            <Botao variante="secundario" onClick={aoFechar}>
              Cancelar (Esc)
            </Botao>
            <Botao type="submit" form="form-fechar-caixa" carregando={enviando}>
              Fechar caixa
            </Botao>
          </>
        )
      }
    >
      <form id="form-fechar-caixa" className={css.formulario} onSubmit={confirmar} noValidate>
        <p className={css.texto}>
          Aberto em {formatarDataHora(atual.abertaEm)} por {atual.abertaPorNome} ·{' '}
          {plural(mostrada.resumo.quantidadeVendas, 'venda')} · {formatarDinheiro(mostrada.resumo.totalVendasCentavos)}
        </p>

        {pendentes > 0 && !fechada && (
          <Aviso tipo="erro">
            {plural(pendentes, 'venda', 'vendas')} deste caixa ainda não {pendentes === 1 ? 'foi enviada' : 'foram enviadas'}.
            Elas não entram na conta abaixo. Se puder, espere enviar antes de fechar.
          </Aviso>
        )}

        <section className={css.secao} aria-label="Dinheiro na gaveta">
          <h3 className={css.secaoTitulo}>Dinheiro na gaveta</h3>
          <ul className={css.conta}>
            {gaveta.map((l) => (
              <li key={l.chave} className={`${css.contaLinha} ${l.sinal === '=' ? css.contaTotal : ''}`}>
                <span className={css.contaSinal} aria-hidden="true">
                  {l.sinal}
                </span>
                <span>{l.rotulo}</span>
                <span className={`${css.contaValor ?? ''} numero`}>{formatarDinheiro(l.valorCentavos)}</span>
              </li>
            ))}
          </ul>
        </section>

        {fechada ? (
          <p className={css.texto}>
            Contado: <strong className="numero">{formatarDinheiro(fechada.contadoCentavos)}</strong>
            {fechada.observacao && <> · {fechada.observacao}</>}
          </p>
        ) : (
          <>
            <CampoDinheiro
              rotulo="Dinheiro contado na gaveta"
              valor={contado}
              aoMudar={(v) => {
                setContado(v);
                setErroContado(null);
              }}
              erro={erroContado}
              data-autofoco
            />
            <Campo
              rotulo="Observação (opcional)"
              value={observacao}
              maxLength={500}
              onChange={(e) => setObservacao(e.target.value)}
              autoComplete="off"
            />
          </>
        )}

        <div
          className={`${css.diferenca} ${diferenca ? CLASSE_DIFERENCA[diferenca.situacao] : ''}`}
          aria-live="polite"
          role="status"
        >
          {diferenca ? diferenca.texto : 'Digite o valor contado'}
        </div>

        <section className={css.secao} aria-label="Conferência das maquininhas">
          <h3 className={css.secaoTitulo}>Para conferir as maquininhas</h3>
          <dl className={css.conferencia}>
            {conferencia.map((l) => (
              <div key={l.chave}>
                <dt>{l.rotulo}</dt>
                <dd className="numero">{formatarDinheiro(l.valorCentavos)}</dd>
              </div>
            ))}
          </dl>
        </section>

        {erro && (
          <p className={`campo__mensagem-erro ${css.erro}`} role="alert">
            {erro}
          </p>
        )}
      </form>
      {fechada && createPortal(<FolhaFechamento s={fechada} />, document.body)}
    </Modal>
  );
}

/** Folha impressa do fechamento (bobina de 80 mm; mesmo padrão do ImpressaoComprovante). */
function FolhaFechamento({ s }: { s: SessaoCaixa }) {
  const esperado = s.esperadoCentavos ?? s.resumo.gaveta.esperadoCentavos;
  const dif = situacaoDiferenca(s.contadoCentavos, esperado);
  return (
    <div className={css.folha} aria-hidden="true">
      <div className={css.cupom}>
        <p className={css.cupomEmpresa}>{NOME_EMPRESA}</p>
        <p className={css.cupomAviso}>Fechamento de caixa · não é documento fiscal</p>
        <p>
          Aberto: {formatarDataHora(s.abertaEm)} · {s.abertaPorNome}
          <br />
          Fechado: {formatarDataHora(s.fechadaEm)} · {s.fechadaPorNome}
          <br />
          {plural(s.resumo.quantidadeVendas, 'venda')} · {formatarDinheiro(s.resumo.totalVendasCentavos)}
        </p>
        <hr />
        {linhasGaveta({ ...s.resumo.gaveta, esperadoCentavos: esperado }).map((l) => (
          <p key={l.chave} className={`${css.cupomLinha} ${l.sinal === '=' ? css.cupomTotal : ''}`}>
            <span>
              {l.sinal ? `${l.sinal} ` : ''}
              {l.rotulo}
            </span>
            <span>{formatarDinheiro(l.valorCentavos)}</span>
          </p>
        ))}
        <p className={css.cupomLinha}>
          <span>Contado</span>
          <span>{formatarDinheiro(s.contadoCentavos)}</span>
        </p>
        {dif && <p className={css.cupomTotal}>{dif.texto}</p>}
        {s.movimentos.length > 0 && (
          <>
            <hr />
            {s.movimentos.map((m) => (
              <p key={m.id} className={css.cupomLinha}>
                <span>
                  {ROTULO_MOVIMENTO[m.tipo]}
                  {m.motivo ? ` · ${m.motivo}` : ''}
                </span>
                <span>{formatarDinheiro(m.valorCentavos)}</span>
              </p>
            ))}
          </>
        )}
        <hr />
        {linhasConferencia(s.resumo).map((l) => (
          <p key={l.chave} className={css.cupomLinha}>
            <span>{l.rotulo}</span>
            <span>{formatarDinheiro(l.valorCentavos)}</span>
          </p>
        ))}
        {s.observacao && <p>Obs.: {s.observacao}</p>}
        <p className={css.cupomAssinatura}>
          ______________________________
          <br />
          Conferido por
        </p>
      </div>
    </div>
  );
}
