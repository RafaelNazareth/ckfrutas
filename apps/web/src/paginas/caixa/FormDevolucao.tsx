import { useMemo, useState, type FormEvent } from 'react';
import { ehUnidade } from '@frutas/dominio';
import { api, ErroApi, mensagemDeErro } from '../../api/cliente.ts';
import { AreaTexto, Aviso, Botao, CampoQuantidade, useAvisos } from '../../componentes/index.ts';
import { formatarDinheiro } from '../../formatos.ts';
import { itensParaDevolver, montarDevolucao, previaValorDevolucao } from './devolucao.ts';
import { quantidadeComUnidade, type VendaDetalhe } from './fechamento.ts';
import { gerarUuid } from './uuid.ts';
import css from './Vendas.module.css';

/**
 * "Devolver itens" (Q-015, PROVISÓRIO): escolhe quantidades por item e o motivo. O estoque volta, o fiado é estornado
 * e o dinheiro sai da gaveta do caixa aberto; Pix/cartão a loja devolve na maquininha/conta.
 */
export function FormDevolucao({ venda, aoVoltar, aoDevolver }: { venda: VendaDetalhe; aoVoltar: () => void; aoDevolver: () => void }) {
  const avisos = useAvisos();
  const itens = useMemo(() => itensParaDevolver(venda), [venda]);
  const [quantidades, setQuantidades] = useState<Record<string, number | null>>({});
  const [motivo, setMotivo] = useState('');
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  // Mesmo id em reenvios (duplo clique / resposta perdida): a API não duplica.
  const [id] = useState(gerarUuid);

  const escolhidos = itens
    .map((i) => ({ itemId: i.id, quantidadeMilesimos: quantidades[i.id] ?? 0 }))
    .filter((x) => x.quantidadeMilesimos > 0);
  const previa = previaValorDevolucao(venda, escolhidos);

  function mudarQuantidade(itemId: string, q: number | null) {
    setQuantidades((qs) => ({ ...qs, [itemId]: q }));
    setErros(({ [`item.${itemId}`]: _, itens: __, ...resto }) => resto);
  }

  async function devolver(e: FormEvent) {
    e.preventDefault();
    const r = montarDevolucao(itens, quantidades, motivo, id);
    if (!r.ok) return setErros(r.erros);
    setSalvando(true);
    try {
      await api('POST', `/api/vendas/${venda.id}/devolucoes`, r.corpo);
      avisos.sucesso('Itens devolvidos');
      aoDevolver();
    } catch (x) {
      const motivoApi = x instanceof ErroApi ? x.porCampo().motivo : undefined;
      setErros(motivoApi ? { motivo: motivoApi } : { geral: mensagemDeErro(x) });
    } finally {
      setSalvando(false);
    }
  }

  if (itens.length === 0) {
    return (
      <Aviso tipo="info">Todos os itens desta venda já foram devolvidos.</Aviso>
    );
  }

  return (
    <form className="formulario" onSubmit={devolver} noValidate>
      <h3 className={css.subtitulo}>Devolver itens</h3>
      {erros.geral && <Aviso tipo="erro">{erros.geral}</Aviso>}
      {erros.itens && <Aviso tipo="erro">{erros.itens}</Aviso>}
      <ul className={css.devolucaoItens}>
        {itens.map((i) => (
          <li key={i.id} className={css.devolucaoItem}>
            <span>
              <strong>{i.nome}</strong>
              <span className="texto-suave">
                {' '}
                · vendido {quantidadeComUnidade(i.vendidoMilesimos, i.unidade)}
                {i.devolvidoMilesimos > 0 && `, já devolvido ${quantidadeComUnidade(i.devolvidoMilesimos, i.unidade)}`}
              </span>
            </span>
            {ehUnidade(i.unidade) && (
              <CampoQuantidade
                rotulo="Devolver"
                unidade={i.unidade}
                valor={quantidades[i.id] ?? null}
                aoMudar={(q) => mudarQuantidade(i.id, q)}
                erro={erros[`item.${i.id}`]}
                dica={`Até ${quantidadeComUnidade(i.restanteMilesimos, i.unidade)}`}
              />
            )}
          </li>
        ))}
      </ul>
      <AreaTexto
        rotulo="Motivo da devolução"
        value={motivo}
        onChange={(ev) => {
          setMotivo(ev.target.value);
          setErros(({ motivo: _, ...resto }) => resto);
        }}
        erro={erros.motivo}
        dica="O estoque volta. Fiado é estornado; dinheiro sai da gaveta do caixa aberto; Pix e cartão devolva na maquininha."
      />
      <p className={css.devolucaoTotal}>
        Volta para o cliente: <strong className="numero">{previa === null ? '—' : formatarDinheiro(previa)}</strong>
      </p>
      <div className="botoes">
        <Botao variante="secundario" onClick={aoVoltar}>
          Voltar
        </Botao>
        <Botao type="submit" variante="perigo" carregando={salvando}>
          Confirmar devolução
        </Botao>
      </div>
    </form>
  );
}
