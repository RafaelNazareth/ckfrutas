import { useState } from 'react';
import { api, mensagemDeErro } from '../../api/cliente.ts';
import { Aviso, Botao, CabecalhoPagina, Carregando, FotoProduto, useAvisos } from '../../componentes/index.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { formatarDataHora } from '../../formatos.ts';
import { formatarWhatsApp, linkDoSite, linkWhatsAppAviso, semInteressado, type InteressadoAviso, type ListaAviseMe, type ProdutoComInteressados } from './logica.ts';
import css from './AviseMe.module.css';

const LINK_SITE = linkDoSite({
  siteUrl: import.meta.env.VITE_SITE_URL,
  demo: import.meta.env.VITE_DEMO_NAVEGADOR === '1',
  baseUrl: import.meta.env.BASE_URL,
  origem: location.origin,
});

/**
 * Rota /avise-me: clientes do site que pediram aviso quando um produto esgotado chegar (IF-02).
 * Os produtos que VOLTARAM ao estoque vêm primeiro, em destaque. "Avisar no WhatsApp" abre a conversa com a
 * mensagem pronta e marca como avisado; nada é enviado sozinho.
 */
export function PaginaAviseMe() {
  const consulta = useConsulta<ListaAviseMe>('/api/avise-me');
  const [tirados, setTirados] = useState<string[]>([]);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const avisos = useAvisos();

  const lista = consulta.dados ? tirados.reduce(semInteressado, consulta.dados) : null;

  async function marcar(i: InteressadoAviso, acao: 'avisado' | 'descartar') {
    setOcupado(i.id);
    try {
      await api('POST', `/api/avise-me/${i.id}/${acao}`);
      setTirados((t) => [...t, i.id]);
      avisos.sucesso(acao === 'avisado' ? `${i.nome}: marcado como avisado` : `Pedido de ${i.nome} descartado`);
    } catch (e) {
      avisos.erro(mensagemDeErro(e));
      consulta.recarregar();
    } finally {
      setOcupado(null);
    }
  }

  return (
    <div className={css.pagina}>
      <CabecalhoPagina
        titulo="Avise-me quando chegar"
        subtitulo="Clientes do site que pediram aviso de produto esgotado. O número é usado só para este aviso."
        acoes={
          <Botao variante="secundario" onClick={() => consulta.recarregar()}>
            Atualizar
          </Botao>
        }
      />

      {consulta.erro && <Aviso tipo="erro">{consulta.erro}</Aviso>}
      {consulta.carregando && !consulta.dados && <Carregando />}
      {lista && lista.voltaram > 0 && (
        <Aviso tipo="sucesso">
          {lista.voltaram === 1 ? '1 produto voltou ao estoque' : `${lista.voltaram} produtos voltaram ao estoque`}: avise quem pediu.
        </Aviso>
      )}
      {!LINK_SITE && lista && lista.produtos.length > 0 && (
        <Aviso tipo="info">O endereço do site não está configurado (VITE_SITE_URL): a mensagem sai sem o link.</Aviso>
      )}
      {lista && lista.produtos.length === 0 && (
        <p className={css.vazio}>Ninguém esperando aviso. Quando um cliente pedir num produto esgotado do site, ele aparece aqui.</p>
      )}

      <ul className={css.lista}>
        {lista?.produtos.map((p) => (
          <CartaoProduto key={p.produtoId} p={p} ocupado={ocupado} aoMarcar={marcar} />
        ))}
      </ul>
    </div>
  );
}

function CartaoProduto({ p, ocupado, aoMarcar }: { p: ProdutoComInteressados; ocupado: string | null; aoMarcar: (i: InteressadoAviso, a: 'avisado' | 'descartar') => void }) {
  return (
    <li className={`${css.produto} ${p.voltou ? css.produtoVoltou : ''}`}>
      <header className={css.topo}>
        <FotoProduto nome={p.nome} fotoUrl={p.fotoUrl} tamanho="m" />
        <div className={css.titulo}>
          <h2>{p.nome}</h2>
          <p>
            {p.interessados.length} {p.interessados.length === 1 ? 'pessoa esperando' : 'pessoas esperando'}
          </p>
        </div>
        {p.voltou ? <span className="selo selo--ok">Voltou ao estoque</span> : <span className="selo selo--alerta">Ainda esgotado</span>}
      </header>
      <ul className={css.pessoas}>
        {p.interessados.map((i) => (
          <li key={i.id}>
            <span className={css.pessoa}>
              <strong>{i.nome}</strong>
              <small>
                {formatarWhatsApp(i.whatsapp)} · pediu em {formatarDataHora(i.criadoEm)}
              </small>
            </span>
            <span className={css.acoes}>
              <a
                className={`botao ${p.voltou ? 'botao--primario' : 'botao--secundario'}`}
                href={linkWhatsAppAviso(p.nome, i, LINK_SITE)}
                target="_blank"
                rel="noreferrer"
                aria-disabled={ocupado === i.id || undefined}
                onClick={() => aoMarcar(i, 'avisado')}
                title="Abre o WhatsApp com a mensagem pronta e marca como avisado"
              >
                <span>Avisar no WhatsApp</span>
              </a>
              <Botao variante="discreto" disabled={ocupado === i.id} onClick={() => aoMarcar(i, 'descartar')}>
                Descartar
              </Botao>
            </span>
          </li>
        ))}
      </ul>
    </li>
  );
}
