import { useState } from 'react';
import { definirLembrarMeusDados, esquecerMeusDados, lembrarMeusDados, lerMeusDados, type DadosLembrados } from '../armazenamento.ts';
import type { DadosPedido } from '../logica/pedido.ts';

/** Dados do formulário de pedido começando pelos lembrados do último pedido feito neste aparelho. */
export function dadosIniciaisDoPedido(): DadosPedido {
  const m = lerMeusDados();
  return { nome: m?.nome ?? '', telefone: m?.telefone ?? '', entrega: m?.entrega ?? 'RETIRADA', endereco: m?.endereco ?? '', pagamento: 'PIX', observacao: '' };
}

/** O que o aparelho passa a lembrar depois de um pedido feito (nada de pagamento ou observação). */
export function dadosParaLembrar(d: DadosPedido): DadosLembrados {
  return { nome: d.nome.trim(), telefone: d.telefone.trim(), entrega: d.entrega, endereco: d.entrega === 'ENTREGA' ? d.endereco.trim() : '' };
}

/**
 * Checkout, etapa "Seus dados": "Lembrar meus dados neste aparelho" (marcado por padrão) e, se já há dados
 * guardados, "Esquecer meus dados" (apaga, limpa o formulário e desmarca).
 */
export function EsquecerDados({ aoEsquecer }: { aoEsquecer: () => void }) {
  const [lembrar, setLembrar] = useState(lembrarMeusDados);
  const [guardados, setGuardados] = useState(() => lerMeusDados() !== null);
  return (
    <div className="lembrar-dados">
      <label className="marcar">
        <input
          type="checkbox"
          checked={lembrar}
          onChange={(e) => {
            setLembrar(e.target.checked);
            definirLembrarMeusDados(e.target.checked);
          }}
        />
        <span>Lembrar nome, WhatsApp e endereço neste aparelho para o próximo pedido</span>
      </label>
      {guardados && (
        <button
          type="button"
          className="link"
          onClick={() => {
            esquecerMeusDados();
            setGuardados(false);
            setLembrar(false);
            aoEsquecer();
          }}
        >
          Esquecer meus dados
        </button>
      )}
    </div>
  );
}
