import { useSyncExternalStore } from 'react';
import type { ConfigBalanca } from './config.ts';
import type { EstadoBalanca } from './motor.ts';
import { configBalanca, estadoBalanca, modoEfetivo, ouvirBalanca } from './servico.ts';

/** Tudo da balança (janela de configuração: inclui o registro de bytes, muda a cada pedido). */
export function useBalanca(): { estado: EstadoBalanca; config: ConfigBalanca; modo: ConfigBalanca['modo'] } {
  const estado = useSyncExternalStore(ouvirBalanca, estadoBalanca);
  const config = useSyncExternalStore(ouvirBalanca, configBalanca);
  return { estado, config, modo: modoEfetivo(config) };
}

export type ResumoBalanca = Pick<EstadoBalanca, 'conexao' | 'situacao' | 'mensagem' | 'descricao'> & { modo: ConfigBalanca['modo'] };

let ultimoResumo: ResumoBalanca | null = null;
function resumo(): ResumoBalanca {
  const e = estadoBalanca();
  const modo = modoEfetivo(configBalanca());
  const r = ultimoResumo;
  if (
    r &&
    r.modo === modo &&
    r.conexao === e.conexao &&
    r.mensagem === e.mensagem &&
    r.descricao === e.descricao &&
    JSON.stringify(r.situacao) === JSON.stringify(e.situacao)
  ) {
    return r;
  }
  ultimoResumo = { modo, conexao: e.conexao, situacao: e.situacao, mensagem: e.mensagem, descricao: e.descricao };
  return ultimoResumo;
}

/** Só o que o caixa mostra (não redesenha o caixa a cada byte enviado). */
export function useResumoBalanca(): ResumoBalanca {
  return useSyncExternalStore(ouvirBalanca, resumo);
}
