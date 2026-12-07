/** Indicador de carregamento. `<Carregando />` ou `<Carregando texto="Buscando clientes…" />`. */
export function Carregando({ texto = 'Carregando…' }: { texto?: string }) {
  return (
    <div className="carregando" role="status">
      <span className="girador" aria-hidden="true" />
      <span>{texto}</span>
    </div>
  );
}
