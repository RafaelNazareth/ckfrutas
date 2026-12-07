import { useState } from 'react';
import { codigoCurtoDoEan, eanValido } from '@frutas/dominio';
import { Botao, Campo, Icone } from '../../componentes/index.ts';
import e from './Produtos.module.css';

/**
 * Lista de códigos de barras de fábrica (leite, queijo embalado…).
 * Dá para bipar com o leitor: ele digita os números e aperta Enter, que aqui adiciona em vez de salvar o formulário.
 * `emUso`: código → nome de outro produto que já usa (aviso antes de ir para a API).
 */
export function CodigosFabrica({
  codigos,
  aoMudar,
  erro,
  emUso,
}: {
  codigos: string[];
  aoMudar: (codigos: string[]) => void;
  erro?: string;
  emUso: (codigo: string) => string | null;
}) {
  const [texto, setTexto] = useState('');
  const [problema, setProblema] = useState<string | null>(null);

  function adicionar() {
    const c = texto.replace(/\D/g, '');
    if (!c) return setProblema('Digite ou bipe o código');
    if (!eanValido(c)) return setProblema('Código inválido: use o EAN de 8 ou 13 números da embalagem');
    if (codigoCurtoDoEan(c) !== null)
      return setProblema(`Esse é o código do livrinho (produto ${codigoCurtoDoEan(c)}), não de fábrica`);
    if (codigos.includes(c)) return setProblema('Esse código já está na lista');
    const outro = emUso(c);
    if (outro) return setProblema(`Esse código já é do produto "${outro}"`);
    aoMudar([...codigos, c]);
    setTexto('');
    setProblema(null);
  }

  return (
    <div className={e.secao}>
      <div className={e.adicionarCodigo}>
        <Campo
          rotulo="Código de barras de fábrica"
          inputMode="numeric"
          autoComplete="off"
          placeholder="Bipe ou digite"
          value={texto}
          maxLength={20}
          erro={problema ?? erro}
          onChange={(ev) => {
            setTexto(ev.target.value);
            setProblema(null);
          }}
          onKeyDown={(ev) => {
            if (ev.key === 'Enter') {
              ev.preventDefault();
              adicionar();
            }
          }}
        />
        <Botao variante="secundario" icone="mais" onClick={adicionar} className={e.botaoAoLadoDoCampo}>
          Adicionar
        </Botao>
      </div>
      {codigos.length > 0 && (
        <ul className={e.listaCodigos} aria-label="Códigos de fábrica">
          {codigos.map((c) => (
            <li key={c} className={e.chip}>
              {c}
              <button
                type="button"
                className={e.chipRemover}
                aria-label={`Remover código ${c}`}
                onClick={() => aoMudar(codigos.filter((x) => x !== c))}
              >
                <Icone nome="fechar" tamanho={18} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
