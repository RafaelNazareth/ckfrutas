import { useState } from 'react';
import { esquecerMeusDados, lerMeusDados } from '../armazenamento.ts';
import { IconeRepetir } from '../componentes/Icones.tsx';
import { useLoja } from '../estado.tsx';
import { dataHora, dinheiro } from '../formatos.ts';
import { itensParaGuardar } from '../logica/repetir.ts';
import type { PedidoGuardado } from '../logica/tipos.ts';
import { servico } from '../servico.ts';

export function PaginaPedidos() {
  const { pedidos, repetir, catalogo, avisar } = useLoja();
  const [repetindo, setRepetindo] = useState<string | null>(null);

  /** Itens guardados no aparelho; pedidos antigos (sem itens guardados) são buscados no servidor. */
  async function pedirDeNovo(p: PedidoGuardado) {
    if (p.itens) return repetir(p.itens);
    setRepetindo(p.codigo);
    try {
      const r = await servico.pedido(p.codigo);
      if (r) repetir(itensParaGuardar(r.pedido.itens));
      else avisar('Não foi possível abrir esse pedido agora');
    } finally {
      setRepetindo(null);
    }
  }

  return (
    <section className="pagina-estreita">
      <h1>Meus pedidos</h1>
      {pedidos.length === 0 ? (
        <div className="estado estado--embutido">
          <p>Você ainda não fez pedidos neste aparelho.</p>
          <a className="botao" href="#/">
            Ver produtos
          </a>
        </div>
      ) : (
        <>
          <p className="pagina-estreita__sub">Os últimos pedidos feitos neste aparelho. Toque para ver o andamento ou peça de novo com os preços de hoje.</p>
          <ul className="lista-pedidos">
            {pedidos.map((p) => (
              <li key={p.codigo} className="lista-pedidos__linha">
                <a href={`#/pedido/${p.codigo}`}>
                  <span>
                    <strong>Pedido nº {p.numero}</strong>
                    <small>
                      {dataHora(p.criadoEm)}
                      {p.itens && ` · ${p.itens.length} ${p.itens.length === 1 ? 'item' : 'itens'}`}
                    </small>
                  </span>
                  <span className="lista-pedidos__dir">
                    <strong>{dinheiro(p.totalCentavos)}</strong>
                    <small>Ver andamento</small>
                  </span>
                </a>
                <button type="button" className="botao botao--secundario lista-pedidos__repetir" disabled={!catalogo || repetindo === p.codigo} onClick={() => void pedirDeNovo(p)}>
                  <IconeRepetir tamanho={18} /> Pedir de novo
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <MeusDados />
    </section>
  );
}

/** Nome, WhatsApp e endereço lembrados do último pedido (preenchem o formulário). Um toque apaga. */
function MeusDados() {
  const [dados, setDados] = useState(lerMeusDados);
  if (!dados) return null;
  return (
    <div className="nota nota--caixa meus-dados">
      <p>
        Este aparelho lembra seus dados do último pedido ({dados.nome}, {dados.telefone}
        {dados.entrega === 'ENTREGA' && dados.endereco ? `, ${dados.endereco}` : ''}) para preencher o próximo.
      </p>
      <button
        type="button"
        className="link"
        onClick={() => {
          esquecerMeusDados();
          setDados(null);
        }}
      >
        Esquecer meus dados
      </button>
    </div>
  );
}
