import { useState, type FormEvent } from 'react';
import { MAX_MOTIVO_MOVIMENTO_CAIXA } from '@frutas/dominio';
import { Botao, Campo, CampoDinheiro, Modal } from '../../componentes/index.ts';
import { formatarDinheiro } from '../../formatos.ts';
import { conferirValorMovimento, type SessaoCaixa, type TipoMovimentoCaixa } from './movimentosCaixa.ts';
import type { DadosMovimento } from './useSessaoCaixa.ts';
import { gerarUuid } from './uuid.ts';
import css from './MovimentosCaixa.module.css';

export interface PropsJanelaMovimento {
  tipo: TipoMovimentoCaixa; // 'SANGRIA' | 'SUPRIMENTO'
  /** Sessão aberta (`useSessaoCaixa().sessao`): mostra o dinheiro esperado na gaveta. */
  sessao: SessaoCaixa;
  /** `useSessaoCaixa().movimentar` */
  movimentar: (m: DadosMovimento, id?: string) => Promise<SessaoCaixa>;
  /** Fechou sem registrar (Cancelar, X ou Esc). */
  aoFechar: () => void;
  /** Registrado com sucesso (recebe a sessão atualizada). */
  aoRegistrar: (sessao: SessaoCaixa) => void;
}

const TEXTOS: Record<TipoMovimentoCaixa, { titulo: string; explicacao: string; botao: string; dicaMotivo: string }> = {
  SANGRIA: {
    titulo: 'Sangria',
    explicacao: 'Retirada de dinheiro da gaveta (ex.: levar ao cofre ou ao banco).',
    botao: 'Registrar sangria',
    dicaMotivo: 'Ex.: depósito no banco, cofre.',
  },
  SUPRIMENTO: {
    titulo: 'Suprimento',
    explicacao: 'Dinheiro colocado na gaveta para reforçar o troco.',
    botao: 'Registrar suprimento',
    dicaMotivo: 'Ex.: troco em moedas.',
  },
};

/** Sangria (retirada) ou suprimento (reforço de troco). Enter confirma, Esc fecha. */
export function JanelaMovimento({ tipo, sessao, movimentar, aoFechar, aoRegistrar }: PropsJanelaMovimento) {
  const [valor, setValor] = useState<number | null>(null);
  const [motivo, setMotivo] = useState('');
  const [erroValor, setErroValor] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [id] = useState(gerarUuid); // mesmo id nas novas tentativas: não duplica
  const t = TEXTOS[tipo];
  const esperado = sessao.resumo.gaveta.esperadoCentavos;

  async function confirmar(e: FormEvent) {
    e.preventDefault();
    if (enviando) return;
    const problema = conferirValorMovimento(tipo, valor, esperado);
    if (problema || valor === null) {
      setErroValor(problema);
      return;
    }
    setEnviando(true);
    setErro(null);
    try {
      aoRegistrar(await movimentar({ tipo, valorCentavos: valor, motivo }, id));
    } catch (err) {
      setErro(err instanceof Error ? err.message : String(err));
      setEnviando(false);
    }
  }

  return (
    <Modal
      aberto
      titulo={t.titulo}
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar}>
            Cancelar (Esc)
          </Botao>
          <Botao type="submit" form="form-movimento-caixa" carregando={enviando}>
            {t.botao} (Enter)
          </Botao>
        </>
      }
    >
      <form id="form-movimento-caixa" className={css.formulario} onSubmit={confirmar} noValidate>
        <p className={css.texto}>{t.explicacao}</p>
        <div className={css.destaque}>
          <span>Esperado na gaveta agora</span>
          <span className={`${css.destaqueValor} numero`}>{formatarDinheiro(esperado)}</span>
        </div>
        <CampoDinheiro
          rotulo={`Valor da ${t.titulo.toLowerCase()}`}
          valor={valor}
          aoMudar={(v) => {
            setValor(v);
            setErroValor(null);
          }}
          erro={erroValor}
          data-autofoco
        />
        <Campo
          rotulo="Motivo (opcional)"
          value={motivo}
          maxLength={MAX_MOTIVO_MOVIMENTO_CAIXA}
          onChange={(e) => setMotivo(e.target.value)}
          dica={t.dicaMotivo}
          autoComplete="off"
        />
        {erro && (
          <p className={`campo__mensagem-erro ${css.erro}`} role="alert">
            {erro}
          </p>
        )}
      </form>
    </Modal>
  );
}
