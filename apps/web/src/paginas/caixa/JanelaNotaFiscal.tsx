import { useState, type FormEvent } from 'react';
import { api, mensagemDeErro } from '../../api/cliente.ts';
import { Aviso, Botao, Campo, Modal } from '../../componentes/index.ts';
import { formatarDinheiro } from '../../formatos.ts';
import type { NotaFiscal } from '../fiscal/tipos.ts';
import {
  classificarFalhaEmissao,
  guardarNotaPendente,
  lerNotasPendentes,
  notaFicouPendente,
  tirarNotaPendente,
  type NotaPendenteCaixa,
} from './notaFiscal.ts';
import type { VendaFila } from './tipos.ts';

function armazem(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

type Resultado = { tipo: 'ok' | 'alerta' | 'erro'; texto: string } | null;

export interface PropsJanelaNotaFiscal {
  /** Última venda concluída neste caixa (null = só as pendentes). */
  venda: VendaFila | null;
  /** Envia a fila de vendas antes de pedir a nota (a venda precisa estar no servidor). */
  aoSincronizar: () => Promise<void>;
  aoFechar: () => void;
  /** Nota autorizada: o caixa guarda para imprimir o DANFE (e imprime sozinho, se `imprimir`). */
  aoAutorizar: (n: NotaFiscal, imprimir: boolean) => void;
}

/**
 * Nota fiscal (NFC-e) da venda que acabou de ser concluída, com CPF/CNPJ opcional (doc 31).
 * NUNCA bloqueia a venda: sem internet, venda ainda na fila ou emissor fora do ar, o pedido fica guardado neste
 * computador e dá para tentar de novo aqui (ou o ADMIN emite em Notas fiscais › Vendas sem nota).
 */
export function JanelaNotaFiscal({ venda, aoSincronizar, aoFechar, aoAutorizar }: PropsJanelaNotaFiscal) {
  const [documento, setDocumento] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<Resultado>(null);
  const [pendentes, setPendentes] = useState<NotaPendenteCaixa[]>(() => lerNotasPendentes(armazem()));

  /** Uma tentativa. Devolve a nota (autorizada ou não) ou null se ficou para depois/recusada. */
  async function tentar(p: { vendaId: string; sequencia: number; documento: string | null }): Promise<Resultado & { nota?: NotaFiscal }> {
    try {
      const n = await api<NotaFiscal>('POST', '/api/fiscal/notas', { vendaId: p.vendaId, documento: p.documento });
      if (n.status === 'AUTORIZADA' || n.status === 'CONTINGENCIA') {
        setPendentes(tirarNotaPendente(armazem(), p.vendaId));
        return {
          tipo: 'ok',
          texto: `Nota nº ${n.numero} da venda ${p.sequencia} ${n.status === 'AUTORIZADA' ? 'autorizada' : 'em contingência'}${n.semValorFiscal ? ' (TESTE: sem valor fiscal)' : ''}.`,
          nota: n,
        };
      }
      if (notaFicouPendente(n.status)) {
        setPendentes(guardarNotaPendente(armazem(), { ...p, desde: new Date().toISOString() }));
        return { tipo: 'alerta', texto: `Venda ${p.sequencia} garantida. Nota pendente: ${n.mensagem ?? 'tente de novo mais tarde.'}` };
      }
      setPendentes(tirarNotaPendente(armazem(), p.vendaId));
      return { tipo: 'erro', texto: `Nota da venda ${p.sequencia} rejeitada: ${n.mensagem ?? ''} A administração corrige e emite em Notas fiscais.` };
    } catch (e) {
      if (classificarFalhaEmissao(e) === 'RECUSADA') {
        if (mensagemDeErro(e).includes('já tem nota')) setPendentes(tirarNotaPendente(armazem(), p.vendaId));
        return { tipo: 'erro', texto: mensagemDeErro(e) };
      }
      setPendentes(guardarNotaPendente(armazem(), { ...p, desde: new Date().toISOString() }));
      return { tipo: 'alerta', texto: `Venda ${p.sequencia} garantida. Sem conexão com o servidor: a nota ficou guardada para emitir depois.` };
    }
  }

  async function emitir(e?: FormEvent) {
    e?.preventDefault();
    if (!venda) return;
    setEnviando(true);
    setResultado(null);
    try {
      await aoSincronizar().catch(() => undefined);
      const r = await tentar({ vendaId: venda.id, sequencia: venda.sequencia, documento: documento.trim() || null });
      setResultado({ tipo: r.tipo, texto: r.texto });
      if (r.nota) aoAutorizar(r.nota, true);
    } finally {
      setEnviando(false);
    }
  }

  async function emitirPendentes() {
    setEnviando(true);
    setResultado(null);
    try {
      await aoSincronizar().catch(() => undefined);
      const textos: string[] = [];
      let pior: 'ok' | 'alerta' | 'erro' = 'ok';
      for (const p of lerNotasPendentes(armazem())) {
        const r = await tentar(p);
        textos.push(r.texto);
        if (r.tipo === 'erro' || (r.tipo === 'alerta' && pior === 'ok')) pior = r.tipo;
        if (r.nota && r.nota.vendaId === venda?.id) aoAutorizar(r.nota, false);
      }
      setResultado({ tipo: pior, texto: textos.join(' ') || 'Nada pendente.' });
    } finally {
      setEnviando(false);
    }
  }

  const outrasPendentes = pendentes.filter((p) => p.vendaId !== venda?.id);

  return (
    <Modal
      aberto
      titulo={venda ? `Nota fiscal da venda nº ${venda.sequencia}` : 'Notas fiscais pendentes'}
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="discreto" onClick={aoFechar}>
            Fechar
          </Botao>
          {venda && (
            <Botao type="submit" form="form-nota-fiscal" carregando={enviando}>
              Emitir NFC-e
            </Botao>
          )}
        </>
      }
    >
      {venda && (
        <form id="form-nota-fiscal" className="formulario" onSubmit={emitir} noValidate>
          <p>
            Total da venda: <strong className="numero">{formatarDinheiro(venda.payload.totalCentavos)}</strong>
          </p>
          <Campo
            rotulo="CPF ou CNPJ na nota (opcional)"
            inputMode="numeric"
            autoComplete="off"
            maxLength={20}
            value={documento}
            dica="Deixe vazio se o cliente não pediu"
            onChange={(e) => setDocumento(e.target.value)}
            autoFocus
          />
        </form>
      )}
      {resultado && <Aviso tipo={resultado.tipo === 'ok' ? 'sucesso' : resultado.tipo === 'erro' ? 'erro' : 'info'}>{resultado.texto}</Aviso>}
      {outrasPendentes.length > 0 && (
        <Aviso
          tipo="info"
          acao={
            <Botao variante="secundario" carregando={enviando} onClick={emitirPendentes}>
              Tentar agora
            </Botao>
          }
        >
          {outrasPendentes.length} nota(s) pendente(s) neste caixa (vendas nº {outrasPendentes.map((p) => p.sequencia).join(', ')}).
        </Aviso>
      )}
    </Modal>
  );
}
