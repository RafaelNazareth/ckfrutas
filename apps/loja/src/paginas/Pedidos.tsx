import { useLoja } from '../estado.tsx';
import { dataHora, dinheiro } from '../formatos.ts';

export function PaginaPedidos() {
  const { pedidos } = useLoja();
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
          <p className="pagina-estreita__sub">Os pedidos feitos neste aparelho. Toque para ver o andamento.</p>
          <ul className="lista-pedidos">
            {pedidos.map((p) => (
              <li key={p.codigo}>
                <a href={`#/pedido/${p.codigo}`}>
                  <span>
                    <strong>Pedido nº {p.numero}</strong>
                    <small>{dataHora(p.criadoEm)}</small>
                  </span>
                  <span className="lista-pedidos__dir">
                    <strong>{dinheiro(p.totalCentavos)}</strong>
                    <small>Ver andamento</small>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
