import type { ReactNode } from 'react';

export interface Coluna<T> {
  titulo: string;
  celula: (linha: T) => ReactNode;
  /** Números e dinheiro à direita. */
  alinhar?: 'esquerda' | 'direita' | 'centro';
  /** Esconde a coluna no celular (informação secundária). */
  esconderNoCelular?: boolean;
}

export interface PropsTabela<T> {
  colunas: readonly Coluna<T>[];
  linhas: readonly T[] | undefined;
  chave: (linha: T) => string;
  /** Linha clicável (abre detalhe). Também funciona com Enter no teclado. */
  aoClicarLinha?: (linha: T) => void;
  /** Texto quando não há linhas (ex.: "Ninguém deve nada."). */
  vazio?: ReactNode;
  /** Linha final (totais). */
  rodape?: ReactNode;
}

/**
 * Tabela simples. No celular vira lista de cartões (cada célula mostra o título da coluna).
 *   <Tabela linhas={clientes} chave={c => c.id} colunas={[{ titulo: 'Nome', celula: c => c.nome }]} />
 */
export function Tabela<T>({ colunas, linhas, chave, aoClicarLinha, vazio = 'Nada para mostrar.', rodape }: PropsTabela<T>) {
  if (!linhas || linhas.length === 0) return <p className="tabela__vazio">{vazio}</p>;
  return (
    <div className="tabela__rolagem">
      <table className={`tabela${aoClicarLinha ? ' tabela--clicavel' : ''}`}>
        <thead>
          <tr>
            {colunas.map((c) => (
              <th key={c.titulo} className={classeColuna(c)} scope="col">
                {c.titulo}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr
              key={chave(l)}
              onClick={aoClicarLinha ? () => aoClicarLinha(l) : undefined}
              onKeyDown={
                aoClicarLinha
                  ? (e) => {
                      if (e.key === 'Enter') aoClicarLinha(l);
                    }
                  : undefined
              }
              tabIndex={aoClicarLinha ? 0 : undefined}
            >
              {colunas.map((c) => (
                <td key={c.titulo} className={classeColuna(c)} data-titulo={c.titulo}>
                  {c.celula(l)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {rodape && <tfoot>{rodape}</tfoot>}
      </table>
    </div>
  );
}

function classeColuna<T>(c: Coluna<T>): string | undefined {
  const cl = [c.alinhar === 'direita' && 'a-direita', c.alinhar === 'centro' && 'a-centro', c.esconderNoCelular && 'so-tela-grande']
    .filter(Boolean)
    .join(' ');
  return cl || undefined;
}
