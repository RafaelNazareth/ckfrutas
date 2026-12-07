import { useEffect, type KeyboardEvent } from 'react';
import { Botao, Modal } from '../../componentes/index.ts';
import { formatarDinheiro, formatarHora } from '../../formatos.ts';
import type { SessaoCaixa } from './movimentosCaixa.ts';
import css from './Caixa.module.css';

export type OpcaoMenuCaixa = 'abrir' | 'SUPRIMENTO' | 'SANGRIA' | 'fechar' | 'situacao';

export interface PropsJanelaMenuCaixa {
  sessao: SessaoCaixa | null;
  carregando: boolean;
  /** Erro ao saber se o caixa está aberto (ex.: sem internet). */
  erro: string | null;
  /** Perfil pode abrir, sangria e suprimento (caixa.movimentar) / fechar (caixa.fechar). */
  podeMovimentar: boolean;
  podeFechar: boolean;
  recarregar: () => Promise<void>;
  aoEscolher: (o: OpcaoMenuCaixa) => void;
  aoFechar: () => void;
}

/**
 * F7: o "menu do caixa", como no PDV de supermercado: abrir com fundo de troco, suprimento, sangria e fechamento.
 * As teclas 1 a 4 escolhem a opção. Regras provisórias: doc 24 (não bloqueia vendas).
 */
export function JanelaMenuCaixa({ sessao, carregando, erro, podeMovimentar, podeFechar, recarregar, aoEscolher, aoFechar }: PropsJanelaMenuCaixa) {
  // Ao abrir o menu, confere a gaveta com as vendas que acabaram de ser enviadas.
  useEffect(() => {
    void recarregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só ao abrir
  }, []);

  const opcoes: { tecla: string; opcao: OpcaoMenuCaixa; titulo: string; texto: string }[] = sessao
    ? [
        ...(podeMovimentar
          ? [
              { tecla: '1', opcao: 'SUPRIMENTO' as const, titulo: 'Suprimento', texto: 'Pôr dinheiro na gaveta (reforço de troco)' },
              { tecla: '2', opcao: 'SANGRIA' as const, titulo: 'Sangria', texto: 'Tirar dinheiro da gaveta (levar ao cofre)' },
            ]
          : []),
        ...(podeFechar ? [{ tecla: '3', opcao: 'fechar' as const, titulo: 'Fechar caixa', texto: 'Contar o dinheiro e conferir com o sistema' }] : []),
      ]
    : podeMovimentar
      ? [{ tecla: '1', opcao: 'abrir' as const, titulo: 'Abrir caixa', texto: 'Informar o fundo de troco que está na gaveta' }]
      : [];
  opcoes.push({ tecla: '4', opcao: 'situacao', titulo: 'Situação do caixa', texto: 'Internet, vendas a enviar e balança' });

  function teclas(e: KeyboardEvent<HTMLDivElement>) {
    const o = opcoes.find((x) => x.tecla === e.key);
    if (o) {
      e.preventDefault();
      aoEscolher(o.opcao);
    }
  }

  const g = sessao?.resumo.gaveta;

  return (
    <Modal
      aberto
      titulo="Caixa"
      aoFechar={aoFechar}
      rodape={
        <Botao variante="secundario" onClick={aoFechar}>
          Voltar à venda (Esc)
        </Botao>
      }
    >
      <div className={css.menuCaixa} onKeyDown={teclas}>
        <div className={`${css.menuCaixaEstado} ${sessao ? css.menuCaixaAberto : ''}`} role="status">
          {carregando && !sessao ? (
            <span>Conferindo…</span>
          ) : sessao && g ? (
            <>
              <span>
                <strong>Caixa aberto</strong> às {formatarHora(sessao.abertaEm)} por {sessao.abertaPorNome}
              </span>
              <span className={css.menuCaixaGaveta}>
                Dinheiro esperado na gaveta <strong className="numero">{formatarDinheiro(g.esperadoCentavos)}</strong>
              </span>
              <span className="texto-suave numero">
                Fundo {formatarDinheiro(g.fundoCentavos)} · vendas em dinheiro {formatarDinheiro(g.vendasDinheiroCentavos)}
                {g.suprimentosCentavos > 0 && ` · suprimentos ${formatarDinheiro(g.suprimentosCentavos)}`}
                {g.sangriasCentavos > 0 && ` · sangrias ${formatarDinheiro(g.sangriasCentavos)}`}
              </span>
            </>
          ) : erro ? (
            <span className="texto-divida">{erro}</span>
          ) : (
            <span>
              <strong>Caixa não aberto hoje.</strong> As vendas funcionam mesmo assim; abra para conferir o dinheiro no fechamento.
            </span>
          )}
        </div>
        <ul className={css.menuCaixaLista}>
          {opcoes.map((o, n) => (
            <li key={o.opcao}>
              <button type="button" className={css.menuCaixaOpcao} onClick={() => aoEscolher(o.opcao)} data-autofoco={n === 0 || undefined}>
                <kbd className={css.tecla}>{o.tecla}</kbd>
                <span>
                  <strong>{o.titulo}</strong>
                  <span className="texto-suave">{o.texto}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
