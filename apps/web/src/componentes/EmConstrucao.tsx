import { CabecalhoPagina } from './CabecalhoPagina.tsx';

/** Placeholder das telas que ainda não foram feitas. Cada módulo troca pelo conteúdo real. */
export function EmConstrucao({ titulo, voltarPara, descricao }: { titulo: string; voltarPara?: string; descricao?: string }) {
  return (
    <>
      <CabecalhoPagina titulo={titulo} voltarPara={voltarPara} />
      <div className="em-construcao">
        <p>Esta tela ainda vai ser feita.</p>
        {descricao && <p className="texto-suave">{descricao}</p>}
      </div>
    </>
  );
}
