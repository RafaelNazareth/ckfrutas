/**
 * Sessão de caixa deste dispositivo (abertura, sangria, suprimento, fechamento — doc 24).
 * PROVISÓRIO (doc 19 item 4): não bloqueia vendas; o Caixa só mostra um aviso quando `sessao` é null.
 * LIMITAÇÃO: sem fila offline — sem internet as ações falham com "Precisa de internet para registrar".
 *
 *   const caixa = useSessaoCaixa();
 *   caixa.sessao      // null = caixa não aberto (ou ainda carregando/sem internet: veja `carregando`/`erro`)
 *   await caixa.abrir(15000)   // lança ErroAcaoCaixa com mensagem pronta para mostrar
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { chamadasCaixa, mensagemAcaoCaixa, type SessaoCaixa, type TipoMovimentoCaixa } from './movimentosCaixa.ts';
import { NOME_DISPOSITIVO, obterArmazenamento } from './useCaixa.ts';
import { gerarUuid } from './uuid.ts';

/** Erro de uma ação do caixa, com mensagem pronta para a tela. */
export class ErroAcaoCaixa extends Error {
  constructor(mensagem: string, options?: { cause?: unknown }) {
    super(mensagem, options);
    this.name = 'ErroAcaoCaixa';
  }
}

export interface DadosMovimento {
  tipo: TipoMovimentoCaixa;
  valorCentavos: number;
  motivo?: string;
}

export interface DadosFechamento {
  contadoCentavos: number;
  observacao?: string;
}

export interface EstadoSessaoCaixa {
  /** Sessão aberta deste caixa; null = não aberto (ou não deu para saber: ver `erro`). */
  sessao: SessaoCaixa | null;
  carregando: boolean;
  /** Erro ao CARREGAR a sessão (ex.: sem internet). As ações lançam o próprio erro. */
  erro: string | null;
  dispositivoId: string | null;
  recarregar: () => Promise<void>;
  /** `id`: passe o mesmo em nova tentativa da mesma janela (a API não duplica). */
  abrir: (fundoCentavos: number, id?: string) => Promise<SessaoCaixa>;
  movimentar: (m: DadosMovimento, id?: string) => Promise<SessaoCaixa>;
  /** Devolve a sessão FECHADA (com o resumo final, para imprimir); depois disso `sessao` volta a null. */
  fechar: (f: DadosFechamento) => Promise<SessaoCaixa>;
}

const chamadas = chamadasCaixa();

export function useSessaoCaixa({ ativo = true }: { ativo?: boolean } = {}): EstadoSessaoCaixa {
  const [dispositivoId, setDispositivoId] = useState<string | null>(null);
  const [sessao, setSessao] = useState<SessaoCaixa | null>(null);
  const [carregando, setCarregando] = useState(ativo);
  const [erro, setErro] = useState<string | null>(null);
  const sessaoRef = useRef<SessaoCaixa | null>(null);
  sessaoRef.current = sessao;

  const obterDispositivo = useCallback(async () => {
    const id = await obterArmazenamento().dispositivoId();
    setDispositivoId(id);
    return id;
  }, []);

  const recarregar = useCallback(async () => {
    if (!ativo) return;
    setCarregando(true);
    try {
      const s = await chamadas.buscar(await obterDispositivo());
      setSessao(s);
      setErro(null);
    } catch (e) {
      // Mantém a sessão que já estava na tela: sem internet não quer dizer que o caixa fechou.
      setErro(mensagemAcaoCaixa(e));
    } finally {
      setCarregando(false);
    }
  }, [ativo, obterDispositivo]);

  useEffect(() => {
    void recarregar();
  }, [recarregar]);

  const executar = useCallback(async (fn: () => Promise<SessaoCaixa>): Promise<SessaoCaixa> => {
    try {
      return await fn();
    } catch (e) {
      throw new ErroAcaoCaixa(mensagemAcaoCaixa(e), { cause: e });
    }
  }, []);

  const exigirSessao = () => {
    const s = sessaoRef.current;
    if (!s) throw new ErroAcaoCaixa('Abra o caixa antes de continuar.');
    return s;
  };

  const abrir = useCallback(
    (fundoCentavos: number, id = gerarUuid()) =>
      executar(async () => {
        const s = await chamadas.abrir({ id, dispositivoId: await obterDispositivo(), dispositivoNome: NOME_DISPOSITIVO, fundoCentavos });
        setSessao(s);
        setErro(null);
        return s;
      }),
    [executar, obterDispositivo],
  );

  const movimentar = useCallback(
    async (m: DadosMovimento, id = gerarUuid()) => {
      const atual = exigirSessao();
      const motivo = m.motivo?.trim();
      return executar(async () => {
        const s = await chamadas.movimentar({
          id,
          sessaoId: atual.id,
          tipo: m.tipo,
          valorCentavos: m.valorCentavos,
          ...(motivo ? { motivo } : {}),
        });
        setSessao(s);
        return s;
      });
    },
    [executar],
  );

  const fechar = useCallback(
    async (f: DadosFechamento) => {
      const atual = exigirSessao();
      return executar(async () => {
        const s = await chamadas.fechar({
          sessaoId: atual.id,
          contadoCentavos: f.contadoCentavos,
          ...(f.observacao?.trim() ? { observacao: f.observacao.trim() } : {}),
        });
        setSessao(null);
        return s;
      });
    },
    [executar],
  );

  return { sessao, carregando, erro, dispositivoId, recarregar, abrir, movimentar, fechar };
}
