import { useEffect, useState, type FormEvent } from 'react';
import { api, ErroApi, mensagemDeErro } from '../../api/cliente.ts';
import type { Produto } from '../../api/tipos.ts';
import { AreaTexto, Aviso, Botao, CampoQuantidade, Modal, useAvisos } from '../../componentes/index.ts';
import { formatarQuantidade } from '../../formatos.ts';
import { corpoAjuste, OPCOES_AJUSTE, type TipoAjusteTela } from './logica.ts';
import { SeletorProduto } from './SeletorProduto.tsx';
import css from './Estoque.module.css';

interface Props {
  aberto: boolean;
  /** Produto já escolhido (veio do histórico) ou null para escolher aqui. */
  produtoInicial: Produto | null;
  produtos: readonly Produto[];
  aoFechar: () => void;
  aoSalvar: () => void;
}

/** Perda (estragou) ou ajuste por contagem. Motivo obrigatório (a API pede pelo menos 3 letras). */
export function ModalPerdaAjuste({ aberto, produtoInicial, produtos, aoFechar, aoSalvar }: Props) {
  const avisos = useAvisos();
  const [produto, setProduto] = useState<Produto | null>(produtoInicial);
  const [tipo, setTipo] = useState<TipoAjusteTela>('PERDA');
  const [quantidade, setQuantidade] = useState<number | null>(null);
  const [motivo, setMotivo] = useState('');
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);

  // Cada vez que abre, começa limpo.
  useEffect(() => {
    if (!aberto) return;
    setProduto(produtoInicial);
    setTipo('PERDA');
    setQuantidade(null);
    setMotivo('');
    setErros({});
  }, [aberto, produtoInicial]);

  const delta = produto && quantidade ? corpoAjuste(produto.id, tipo, quantidade, motivo).deltaMilesimos : null;
  // Tirar mais do que tem: deixa lançar (a contagem pode estar certa e o saldo errado), mas avisa antes.
  const ficaNegativo = produto !== null && delta !== null && delta < 0 && produto.saldoMilesimos + delta < 0;

  /** Mudou o campo: o erro dele some. */
  function limparErro(campo: string) {
    setErros((e) => (e[campo] ? { ...e, [campo]: '' } : e));
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const novos: Record<string, string> = {};
    if (!produto) novos.produtoId = 'Escolha o produto';
    if (quantidade === null || quantidade <= 0) novos.deltaMilesimos = 'Informe a quantidade';
    if (motivo.trim().length < 3) novos.motivo = 'Conte o motivo (ex.: "morango amassou")';
    setErros(novos);
    if (Object.keys(novos).length > 0 || !produto || quantidade === null) return;

    setSalvando(true);
    try {
      await api('POST', '/api/estoque/ajustes', corpoAjuste(produto.id, tipo, quantidade, motivo));
      avisos.sucesso(tipo === 'PERDA' ? 'Perda lançada' : 'Ajuste lançado');
      aoSalvar();
    } catch (x) {
      if (x instanceof ErroApi) setErros(x.porCampo());
      avisos.erro(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal
      aberto={aberto}
      titulo="Perda / ajuste"
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao type="submit" form="form-perda-ajuste" carregando={salvando}>
            {tipo === 'PERDA' ? 'Lançar perda' : 'Lançar ajuste'}
          </Botao>
        </>
      }
    >
      <form id="form-perda-ajuste" className="formulario" onSubmit={salvar} noValidate>
        <SeletorProduto
          rotulo="Produto"
          produtos={produtos}
          valor={produto}
          aoMudar={(p) => {
            setProduto(p ? (produtos.find((x) => x.id === p.id) ?? null) : null);
            // Outro produto: a quantidade digitada era do anterior (unidade pode ser outra).
            setQuantidade(null);
            limparErro('produtoId');
          }}
          erro={erros.produtoId}
          autoFocus={!produtoInicial}
        />
        <fieldset className={css.opcoes}>
          <legend>O que aconteceu?</legend>
          {OPCOES_AJUSTE.map((o) => (
            <label key={o.valor} className={css.opcao}>
              <input
                type="radio"
                name="tipo-ajuste"
                value={o.valor}
                checked={tipo === o.valor}
                onChange={() => {
                  setTipo(o.valor);
                  limparErro('deltaMilesimos');
                }}
              />
              <span>
                <span className={css.opcaoTitulo}>{o.rotulo}</span>
                <span className={css.opcaoDica}>{o.dica}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <CampoQuantidade
          rotulo={tipo === 'AJUSTE_MAIS' ? 'Quantidade a somar' : 'Quantidade a tirar'}
          unidade={produto?.unidade ?? 'KG'}
          valor={quantidade}
          aoMudar={(q) => {
            setQuantidade(q);
            limparErro('deltaMilesimos');
          }}
          erro={erros.deltaMilesimos}
          disabled={!produto}
          required
        />
        <AreaTexto
          rotulo="Motivo"
          value={motivo}
          onChange={(e) => {
            setMotivo(e.target.value);
            limparErro('motivo');
          }}
          erro={erros.motivo}
          placeholder="Ex.: caixa de morango amassada"
          maxLength={300}
          rows={2}
          required
        />
        {produto && delta !== null && (
          <p className={css.previa} role="status">
            Saldo: {formatarQuantidade(produto.saldoMilesimos, produto.unidade)} →{' '}
            {formatarQuantidade(produto.saldoMilesimos + delta, produto.unidade)}
          </p>
        )}
        {ficaNegativo && produto && (
          <Aviso tipo="info">
            {tipo === 'PERDA' ? 'A perda' : 'O ajuste'} é maior que o estoque registrado (
            {formatarQuantidade(Math.max(produto.saldoMilesimos, 0), produto.unidade)}). O saldo vai ficar negativo. Confira antes de
            lançar.
          </Aviso>
        )}
      </form>
    </Modal>
  );
}
