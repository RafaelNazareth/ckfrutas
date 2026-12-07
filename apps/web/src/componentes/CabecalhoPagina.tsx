import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Icone } from './Icone.tsx';

export interface PropsCabecalho {
  titulo: string;
  /** Uma linha curta abaixo do título (opcional). */
  subtitulo?: ReactNode;
  /** Caminho do botão "Voltar" (ex.: "/clientes"). */
  voltarPara?: string;
  /** Botões à direita (no celular vão para baixo do título). */
  acoes?: ReactNode;
}

/** Topo de toda página: título grande, voltar e ações. */
export function CabecalhoPagina({ titulo, subtitulo, voltarPara, acoes }: PropsCabecalho) {
  return (
    <header className="cabecalho-pagina">
      {voltarPara && (
        <Link to={voltarPara} className="cabecalho-pagina__voltar">
          <Icone nome="voltar" tamanho={20} />
          Voltar
        </Link>
      )}
      <div className="cabecalho-pagina__linha">
        <div>
          <h1 className="cabecalho-pagina__titulo">{titulo}</h1>
          {subtitulo && <p className="cabecalho-pagina__subtitulo">{subtitulo}</p>}
        </div>
        {acoes && <div className="cabecalho-pagina__acoes">{acoes}</div>}
      </div>
    </header>
  );
}
