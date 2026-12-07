/**
 * Estado do caixa ligado ao navegador: armazenamento (IndexedDB), catálogo, clientes, fila e conexão.
 * Ciclo (doc 11 §11.4): ao abrir, a cada 30 s, no evento `online` e logo após cada venda —
 * primeiro envia a fila (push), depois confere o catálogo (pull).
 * "Online" = a última chamada à API funcionou (o evento `online` do navegador não é confiável).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, comQuery, mensagemDeErro } from '../../api/cliente.ts';
import type { Cliente } from '../../api/tipos.ts';
import { ArmazenamentoMemoria, type ArmazenamentoCaixa } from './armazenamento.ts';
import { ArmazenamentoDexie, temIndexedDb } from './armazenamentoDexie.ts';
import { atualizarCatalogo, prepararClientes, type EstadoCatalogo } from './catalogo.ts';
import { montarVendaFila, type DadosVenda } from './carrinho.ts';
import { comExclusao, ehErroTemporario, resolverRejeitada, sincronizarFila, type CorpoSincronizar } from './fila.ts';
import type { ClientesGuardados, Conflito, RespostaCatalogo, ResultadoSync, VendaFila } from './tipos.ts';
import { gerarUuid } from './uuid.ts';

export const INTERVALO_SYNC_MS = 30_000;
/** PENDENTE: nome do caixa configurável (hoje um só caixa no balcão). */
export const NOME_DISPOSITIVO = 'Caixa do balcão';

let armazenamentoUnico: ArmazenamentoCaixa | null = null;
export function obterArmazenamento(): ArmazenamentoCaixa {
  armazenamentoUnico ??= temIndexedDb() ? new ArmazenamentoDexie() : new ArmazenamentoMemoria();
  return armazenamentoUnico;
}

export type Conexao = 'VERIFICANDO' | 'ONLINE' | 'OFFLINE';
export type Persistencia = 'VERIFICANDO' | 'GARANTIDA' | 'NEGADA' | 'INDISPONIVEL';

export interface AvisoConflito {
  sequencia: number;
  conflitos: Conflito[];
}

const enviarLote = (corpo: CorpoSincronizar) => api<{ resultados: ResultadoSync[] }>('POST', '/api/vendas/sincronizar', corpo);
const buscarCatalogo = (versao: string | null) => api<RespostaCatalogo>('GET', comQuery('/api/caixa/catalogo', { versao }));

export function useCaixa({ usuarioId, podeVerClientes }: { usuarioId: string; podeVerClientes: boolean }) {
  const arm = useRef(obterArmazenamento()).current;
  const [catalogo, setCatalogo] = useState<EstadoCatalogo | null>(null);
  const [catalogoConferidoEm, setCatalogoConferidoEm] = useState<string | null>(null);
  const [clientes, setClientes] = useState<ClientesGuardados | null>(null);
  const [pendentes, setPendentes] = useState<VendaFila[]>([]);
  const [rejeitadas, setRejeitadas] = useState<VendaFila[]>([]);
  const [conexao, setConexao] = useState<Conexao>('VERIFICANDO');
  const [sincronizando, setSincronizando] = useState(false);
  /** Erro 4xx do lote inteiro: envio automático pausado até o operador mandar tentar de novo. */
  const [envioPausado, setEnvioPausado] = useState<string | null>(null);
  const [ultimoErroEnvio, setUltimoErroEnvio] = useState<string | null>(null);
  const [conflitos, setConflitos] = useState<AvisoConflito[]>([]);
  const [persistencia, setPersistencia] = useState<Persistencia>('VERIFICANDO');
  const [erroArmazenamento, setErroArmazenamento] = useState<string | null>(null);
  const pausadoRef = useRef<string | null>(null);

  const recarregarFila = useCallback(async () => {
    try {
      const [p, r] = await Promise.all([arm.listarVendas('PENDENTE'), arm.listarVendas('REJEITADA')]);
      setPendentes(p);
      setRejeitadas(r);
    } catch (e) {
      setErroArmazenamento(mensagemDeErro(e));
    }
  }, [arm]);

  const conferirCatalogo = useCallback(async () => {
    const r = await atualizarCatalogo(arm, buscarCatalogo);
    setCatalogo(r);
    if (r.origem === 'SERVIDOR') {
      setCatalogoConferidoEm(new Date().toISOString());
      setConexao('ONLINE');
    } else if (r.erro && ehErroTemporario(r.erro)) {
      setConexao('OFFLINE');
    }
    return r;
  }, [arm]);

  const conferirClientes = useCallback(async () => {
    if (!podeVerClientes) return;
    try {
      const lista = await api<Cliente[]>('GET', '/api/clientes');
      const c = prepararClientes(lista, new Date().toISOString());
      await arm.gravarClientes(c);
      setClientes(c);
    } catch {
      /* sem rede: continua com a lista guardada */
    }
  }, [arm, podeVerClientes]);

  /** Envia a fila (se não estiver pausada por erro 4xx, salvo `forcar`). */
  const sincronizar = useCallback(
    async (forcar = false) => {
      if (pausadoRef.current && !forcar) return;
      if (forcar) {
        pausadoRef.current = null;
        setEnvioPausado(null);
      }
      setSincronizando(true);
      try {
        const r = await comExclusao(() => sincronizarFila(arm, enviarLote, { dispositivoNome: NOME_DISPOSITIVO }));
        if (!r || r.tipo === 'NADA') return;
        if (r.tipo === 'OK') {
          setConexao('ONLINE');
          setUltimoErroEnvio(null);
        } else if (r.tipo === 'SEM_REDE') {
          setConexao(r.enviadas > 0 ? 'ONLINE' : 'OFFLINE');
          setUltimoErroEnvio(r.mensagem);
        } else {
          setConexao('ONLINE');
          pausadoRef.current = r.mensagem;
          setEnvioPausado(`${r.mensagem} (erro ${r.status})`);
        }
        if (r.comConflito.length > 0) {
          setConflitos((atual) =>
            [...r.comConflito.map((v) => ({ sequencia: v.sequencia, conflitos: v.conflitos ?? [] })), ...atual].slice(0, 5),
          );
        }
      } catch (e) {
        setErroArmazenamento(mensagemDeErro(e));
      } finally {
        setSincronizando(false);
        await recarregarFila();
      }
    },
    [arm, recarregarFila],
  );

  const ciclo = useCallback(async () => {
    await sincronizar();
    await conferirCatalogo();
  }, [sincronizar, conferirCatalogo]);

  // Abertura: armazenamento persistente, dados guardados, depois rede.
  useEffect(() => {
    let vivo = true;
    void (async () => {
      try {
        const guardado = await arm.lerCatalogo();
        if (vivo && guardado) setCatalogo((atual) => atual ?? { catalogo: guardado, origem: 'GUARDADO' });
        const cli = await arm.lerClientes();
        if (vivo && cli) setClientes((atual) => atual ?? cli);
        await arm.dispositivoId();
      } catch (e) {
        if (vivo) setErroArmazenamento(mensagemDeErro(e));
      }
      await recarregarFila();
      if (!vivo) return;
      await ciclo();
      await conferirClientes();
    })();
    void pedirPersistencia().then((p) => vivo && setPersistencia(p));
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só ao abrir
  }, []);

  // A cada 30 s e quando a rede volta.
  useEffect(() => {
    const t = setInterval(() => void ciclo(), INTERVALO_SYNC_MS);
    const aoVoltar = () => void ciclo().then(conferirClientes);
    const aoCair = () => setConexao('OFFLINE');
    window.addEventListener('online', aoVoltar);
    window.addEventListener('offline', aoCair);
    return () => {
      clearInterval(t);
      window.removeEventListener('online', aoVoltar);
      window.removeEventListener('offline', aoCair);
    };
  }, [ciclo, conferirClientes]);

  /** Grava a venda na fila (sem esperar rede) e dispara o envio em segundo plano. */
  const registrarVenda = useCallback(
    async (dados: Omit<DadosVenda, 'id' | 'sequencia' | 'criadaEm' | 'usuarioId'>): Promise<VendaFila> => {
      const id = gerarUuid();
      const criadaEm = new Date().toISOString();
      montarVendaFila({ ...dados, id, sequencia: 1, criadaEm, usuarioId }); // confere antes de reservar a sequência
      const venda = await arm.adicionarVenda((sequencia) => montarVendaFila({ ...dados, id, sequencia, criadaEm, usuarioId }));
      await recarregarFila();
      void sincronizar();
      return venda;
    },
    [arm, usuarioId, recarregarFila, sincronizar],
  );

  const darPorResolvida = useCallback(
    async (v: VendaFila, justificativa: string) => {
      await arm.atualizarVendas([resolverRejeitada(v, justificativa, new Date().toISOString())]);
      await recarregarFila();
    },
    [arm, recarregarFila],
  );

  /** Exportação de emergência (doc 11 §11.5): baixa tudo o que não foi enviado em JSON. */
  const exportarPendencias = useCallback(async () => {
    const [p, r] = await Promise.all([arm.listarVendas('PENDENTE'), arm.listarVendas('REJEITADA')]);
    const corpo = { dispositivoId: await arm.dispositivoId(), exportadoEm: new Date().toISOString(), pendentes: p, rejeitadas: r };
    const url = URL.createObjectURL(new Blob([JSON.stringify(corpo, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `caixa-pendencias-${corpo.exportadoEm.slice(0, 19).replace(/[:T]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [arm]);

  return {
    catalogo,
    catalogoConferidoEm,
    clientes,
    pendentes,
    rejeitadas,
    conexao,
    sincronizando,
    envioPausado,
    ultimoErroEnvio,
    conflitos,
    limparConflitos: () => setConflitos([]),
    persistencia,
    erroArmazenamento,
    sincronizar,
    registrarVenda,
    darPorResolvida,
    exportarPendencias,
  };
}

async function pedirPersistencia(): Promise<Persistencia> {
  try {
    const s = navigator.storage;
    if (!s?.persist) return 'INDISPONIVEL';
    if (await s.persisted()) return 'GARANTIDA';
    return (await s.persist()) ? 'GARANTIDA' : 'NEGADA';
  } catch {
    return 'INDISPONIVEL';
  }
}
