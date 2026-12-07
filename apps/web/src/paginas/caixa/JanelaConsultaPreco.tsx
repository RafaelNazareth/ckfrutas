import { useState, type FormEvent } from 'react';
import { Botao, FotoProduto, Modal } from '../../componentes/index.ts';
import { buscarPorNome, resolverEntrada, type IndiceCatalogo } from './entrada.ts';
import { precoPorUnidade } from './teclasRapidas.ts';
import type { ProdutoCaixa } from './tipos.ts';
import css from './Caixa.module.css';

export interface PropsConsultaPreco {
  indice: IndiceCatalogo;
  aoFechar: () => void;
}

/**
 * F3: consulta de preço, como no supermercado. Passa o código (leitor) ou digita o nome;
 * mostra o preço grande e NÃO inclui nada na venda.
 */
export function JanelaConsultaPreco({ indice, aoFechar }: PropsConsultaPreco) {
  const [texto, setTexto] = useState('');
  const [achados, setAchados] = useState<ProdutoCaixa[]>([]);
  const [erro, setErro] = useState<string | null>(null);

  function aoMudar(v: string) {
    setTexto(v);
    setErro(null);
    // Letras: mostra enquanto digita. Números (leitor): espera o Enter.
    if (/\p{L}/u.test(v) && v.trim().length >= 2) setAchados(buscarPorNome(indice, v));
    else if (!v.trim()) setAchados([]);
  }

  function consultar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!texto.trim()) return;
    const r = resolverEntrada(indice, texto);
    if (r.tipo === 'PRODUTO') {
      setAchados([r.produto]);
      setErro(null);
    } else if (r.tipo === 'BUSCA') {
      setAchados(r.resultados);
      setErro(r.resultados.length ? null : `Nenhum produto com "${r.termo}"`);
    } else {
      setAchados([]);
      setErro(r.mensagem);
    }
    // Deixa o texto marcado: o próximo código lido substitui.
    (e.currentTarget.elements.namedItem('consulta') as HTMLInputElement | null)?.select();
  }

  const [primeiro, ...outros] = achados;

  return (
    <Modal
      aberto
      titulo="Consultar preço"
      aoFechar={aoFechar}
      rodape={
        <Botao variante="secundario" onClick={aoFechar}>
          Voltar à venda (Esc)
        </Botao>
      }
    >
      <form className={css.consulta} onSubmit={consultar}>
        <input
          name="consulta"
          className={css.janelaFiadoBusca}
          placeholder="Passe o código ou digite o nome"
          aria-label="Código ou nome do produto"
          autoComplete="off"
          spellCheck={false}
          value={texto}
          onChange={(e) => aoMudar(e.target.value)}
          data-autofoco
        />
        <div aria-live="polite">
          {erro && <p className="campo__mensagem-erro">{erro}</p>}
          {primeiro && (
            <div className={css.consultaAchado}>
              <FotoProduto nome={primeiro.nome} fotoUrl={primeiro.fotoUrl} tamanho="g" prioridade className={css.consultaFoto} />
              <span className={css.consultaNome}>{primeiro.nome}</span>
              <strong className={`${css.consultaPreco} numero`}>{precoPorUnidade(primeiro)}</strong>
              <span className="texto-suave">
                Código {primeiro.codigoCurto}
                {primeiro.esgotado && ' · marcado como esgotado'}
              </span>
            </div>
          )}
          {outros.length > 0 && (
            <ul className={css.consultaOutros} aria-label="Outros produtos parecidos">
              {outros.map((p) => (
                <li key={p.id}>
                  <FotoProduto nome={p.nome} fotoUrl={p.fotoUrl} />
                  <span>{p.nome}</span>
                  <span className="numero">{precoPorUnidade(p)}</span>
                </li>
              ))}
            </ul>
          )}
          {!primeiro && !erro && <p className="texto-suave">Nada é incluído na venda. Esc volta para o caixa.</p>}
        </div>
      </form>
    </Modal>
  );
}
