import { useState } from 'react';
import { Link } from 'react-router';
import { UNIDADES } from '@frutas/dominio';
import { Aviso, Botao, CabecalhoPagina, Carregando, FotoProduto } from '../../componentes/index.ts';
import { formatarData, formatarDinheiro, hojeNaLoja } from '../../formatos.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { CodigoBarras } from './CodigoBarras.tsx';
import { agruparPorCategoria, type ItemLivrinho } from './logica.ts';
import e from './Livrinho.module.css';

const CHAVE_PRECO = 'frutas.livrinho.mostrarPreco';

function lerPreferencia(): boolean {
  try {
    return localStorage.getItem(CHAVE_PRECO) !== 'nao';
  } catch {
    return true;
  }
}

function gravarPreferencia(v: boolean): void {
  try {
    localStorage.setItem(CHAVE_PRECO, v ? 'sim' : 'nao');
  } catch {
    /* sem armazenamento: vale só nesta tela */
  }
}

/** Folha A4 só enquanto esta página está aberta (não mexe na impressão das outras telas). */
const ESTILO_PAGINA = `@page { size: A4 portrait; margin: 10mm 10mm 12mm; @bottom-center { content: "Página " counter(page) " de " counter(pages); font-size: 8pt; } }`;

/** Rota /livrinho — livrinho de códigos do balcão (para imprimir). API: GET /api/livrinho */
export function PaginaLivrinho() {
  const { pode } = useSessao();
  const { dados, erro, carregando, recarregar } = useConsulta<ItemLivrinho[]>('/api/livrinho');
  const [mostrarPreco, setMostrarPreco] = useState(lerPreferencia);
  const hoje = formatarData(hojeNaLoja());
  const grupos = dados ? agruparPorCategoria(dados) : [];

  return (
    <section>
      <style>{ESTILO_PAGINA}</style>
      <div className={e.soTela}>
        <CabecalhoPagina
          titulo="Livrinho de códigos"
          subtitulo={
            dados
              ? `${dados.length} ${dados.length === 1 ? 'produto' : 'produtos'} · aponte o leitor ou digite o número grande`
              : undefined
          }
          acoes={
            <Botao icone="caderno" onClick={() => window.print()} disabled={!dados?.length}>
              Imprimir
            </Botao>
          }
        />
        <div className={e.controles}>
          <label className={e.alternar}>
            <input
              type="checkbox"
              checked={mostrarPreco}
              onChange={(ev) => {
                setMostrarPreco(ev.target.checked);
                gravarPreferencia(ev.target.checked);
              }}
            />
            Mostrar preço
          </label>
          <span className={e.dica}>
            {mostrarPreco
              ? 'Preço muda: sem preço a folha impressa dura mais.'
              : 'Sem preço: a folha impressa vale por mais tempo.'}
          </span>
        </div>
      </div>

      {carregando && !dados && <Carregando texto="Montando o livrinho…" />}
      {erro && (
        <div className={e.soTela}>
          <Aviso
            tipo="erro"
            acao={
              <Botao variante="secundario" onClick={recarregar}>
                Tentar de novo
              </Botao>
            }
          >
            {erro}
          </Aviso>
        </div>
      )}
      {dados && dados.length === 0 && (
        <p className="tabela__vazio">
          Nenhum produto ativo ainda.{' '}
          {pode('produto.editar') ? (
            <Link to="/produtos/novo">Cadastrar o primeiro produto</Link>
          ) : (
            'Peça para a administração cadastrar.'
          )}
        </p>
      )}

      {grupos.length > 0 && (
        <>
          <header className={e.cabecalhoImpressao}>
            <strong>Livrinho de códigos — {hoje}</strong>
            <span>{mostrarPreco ? 'Preços valem na data impressa' : 'Digite o número grande ou leia o código de barras'}</span>
          </header>
          <div className={e.livro}>
            {grupos.map((g) => (
              <section key={g.titulo} className={e.grupo} aria-label={g.titulo}>
                <h2>
                  {g.titulo}
                  <span className={`selo ${e.contagemGrupo}`}>
                    {g.itens.length} {g.itens.length === 1 ? 'produto' : 'produtos'}
                  </span>
                </h2>
                <ol className={e.lista}>
                  {g.itens.map((i) => (
                    <li key={i.codigoCurto} className={e.linha}>
                      <span className={e.codigo} aria-label={`Código ${i.codigoCurto}`}>
                        {i.codigoCurto}
                      </span>
                      <FotoProduto nome={i.nome} fotoUrl={i.fotoUrl} className={e.foto} />
                      <span className={e.texto}>
                        <span className={e.nome}>{i.nome}</span>
                        <span className={e.detalhe}>
                          {UNIDADES[i.unidade]?.rotulo ?? i.unidade}
                          {mostrarPreco && (
                            <>
                              {' · '}
                              <span className={e.preco}>{formatarDinheiro(i.precoCentavos)}</span>
                            </>
                          )}
                        </span>
                      </span>
                      <CodigoBarras ean={i.eanLivrinho} className={e.barras} />
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
