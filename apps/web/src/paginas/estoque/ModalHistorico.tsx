import { useState } from 'react';
import { UNIDADES } from '@frutas/dominio';
import { api, mensagemDeErro } from '../../api/cliente.ts';
import type { Produto } from '../../api/tipos.ts';
import { Aviso, Botao, Carregando, Modal, useAvisos } from '../../componentes/index.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { formatarDataHora, formatarDinheiro, formatarQuantidade } from '../../formatos.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { formatarDelta, rotuloMovimentacao, type Movimentacao } from './logica.ts';
import { SelosSituacao } from './SelosSituacao.tsx';
import css from './Estoque.module.css';

interface Props {
  produto: Produto | null;
  aoFechar: () => void;
  /** Abre o modal de perda/ajuste já com este produto. */
  aoLancarPerda: (p: Produto) => void;
  /** Algo mudou (esgotado): recarregar a lista. */
  aoAlterar: () => void;
}

/** Histórico de movimentações de um produto + marcar/desmarcar esgotado. */
export function ModalHistorico({ produto, aoFechar, aoLancarPerda, aoAlterar }: Props) {
  const { pode } = useSessao();
  const avisos = useAvisos();
  const { dados, erro, carregando, recarregar } = useConsulta<Movimentacao[]>(
    produto ? `/api/estoque/${produto.id}/movimentacoes` : null,
  );
  const [salvando, setSalvando] = useState(false);
  const [esgotado, setEsgotado] = useState<boolean | null>(null);
  const esgotadoAgora = esgotado ?? produto?.esgotadoManual ?? false;

  async function alternarEsgotado() {
    if (!produto) return;
    setSalvando(true);
    try {
      await api('POST', `/api/produtos/${produto.id}/esgotado`, { esgotado: !esgotadoAgora });
      setEsgotado(!esgotadoAgora);
      avisos.sucesso(!esgotadoAgora ? `${produto.nome} marcado como esgotado` : `${produto.nome} disponível de novo`);
      aoAlterar();
    } catch (e) {
      avisos.erro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  function fechar() {
    setEsgotado(null);
    aoFechar();
  }

  return (
    <Modal
      aberto={produto !== null}
      titulo={produto ? produto.nome : 'Histórico'}
      aoFechar={fechar}
      rodape={
        produto && (
          <>
            {pode('produto.marcar_esgotado') && (
              <Botao variante="secundario" carregando={salvando} onClick={alternarEsgotado}>
                {esgotadoAgora ? 'Tem de novo' : 'Marcar esgotado'}
              </Botao>
            )}
            {pode('estoque.perda_ajuste') && (
              <Botao variante="secundario" onClick={() => aoLancarPerda(produto)}>
                Perda / ajuste
              </Botao>
            )}
            <Botao onClick={fechar}>Fechar</Botao>
          </>
        )
      }
    >
      {produto && (
        <>
          <div className={css.topoHistorico}>
            <div>
              <span className="texto-suave">Saldo atual · cód. {produto.codigoCurto}</span>
              <div className={css.saldoGrande}>{formatarQuantidade(produto.saldoMilesimos, produto.unidade)}</div>
            </div>
            <SelosSituacao saldoMilesimos={produto.saldoMilesimos} esgotadoManual={esgotadoAgora} />
          </div>
          <h3 className={css.tituloSecao}>Movimentações</h3>
          {carregando && <Carregando texto="Buscando histórico…" />}
          {erro && (
            <Aviso tipo="erro" acao={<Botao variante="discreto" onClick={recarregar}>Tentar de novo</Botao>}>
              {erro}
            </Aviso>
          )}
          {!carregando && !erro && dados && dados.length === 0 && (
            <p className="tabela__vazio">Nenhuma movimentação ainda. Lance uma compra para dar entrada.</p>
          )}
          {!carregando && dados && dados.length > 0 && (
            <ul className={css.movs}>
              {dados.map((m) => (
                <li key={m.id} className={css.mov}>
                  <span className={css.movTipo}>{rotuloMovimentacao(m)}</span>
                  <span className={`${css.movDelta} ${m.deltaMilesimos > 0 ? css.movMais : css.movMenos}`}>
                    {formatarDelta(m.deltaMilesimos, produto.unidade)}
                  </span>
                  <span className={css.movDetalhe}>
                    {formatarDataHora(m.ocorridoEm)}
                    {m.usuarioNome && ` · ${m.usuarioNome}`}
                    {m.custoUnitarioCentavos !== null &&
                      ` · custo ${formatarDinheiro(m.custoUnitarioCentavos)}/${UNIDADES[produto.unidade].abreviacao}`}
                  </span>
                  {m.motivo && <span className={css.movMotivo}>“{m.motivo}”</span>}
                </li>
              ))}
            </ul>
          )}
          {dados && dados.length >= 500 && <p className="texto-suave">Mostrando as 500 mais recentes.</p>}
        </>
      )}
    </Modal>
  );
}
