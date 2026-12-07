import { useState, useSyncExternalStore } from 'react';
import { Aviso } from './Aviso.tsx';
import { Botao } from './Botao.tsx';
import { decidirAtualizacao } from './atualizacao.ts';
import { atualizarAgora, contarVendasPendentes, haNovaVersao, inscreverNovaVersao } from './pwa.ts';
import estilos from './AvisoAtualizacao.module.css';

/**
 * "Nova versão disponível — Atualizar". Montado fora do Layout (main.tsx), aparece também no caixa em tela cheia.
 * A nova versão só é ativada com a fila de vendas do caixa vazia (doc 11); senão, pede para enviar antes.
 */
export function AvisoAtualizacao() {
  const novaVersao = useSyncExternalStore(inscreverNovaVersao, haNovaVersao, () => false);
  const [conferindo, setConferindo] = useState(false);
  const [bloqueio, setBloqueio] = useState<string | null>(null);

  if (!novaVersao) return null;

  async function atualizar() {
    setConferindo(true);
    setBloqueio(null);
    try {
      const decisao = decidirAtualizacao(await contarVendasPendentes());
      if (!decisao.pode) return setBloqueio(decisao.mensagem);
      await atualizarAgora(); // recarrega a página com a versão nova
    } finally {
      setConferindo(false);
    }
  }

  return (
    <div className={estilos.caixa}>
      <Aviso
        tipo={bloqueio ? 'erro' : 'info'}
        acao={
          <Botao variante="secundario" onClick={atualizar} carregando={conferindo}>
            Atualizar
          </Botao>
        }
      >
        Nova versão disponível.
        {bloqueio && <div className={estilos.bloqueio}>{bloqueio}</div>}
      </Aviso>
    </div>
  );
}
