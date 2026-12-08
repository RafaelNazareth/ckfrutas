/** Peças pequenas usadas por mais de um bloco dos relatórios. */
import { useState, type ReactNode } from 'react';
import { Aviso, Botao, useAvisos } from '../../componentes/index.ts';
import { mensagemDeErro } from '../../api/cliente.ts';
import { baixarArquivo } from './arquivo.ts';
import { IconeExtra } from './IconeExtra.tsx';
import { textoVariacao } from './logica.ts';
import css from './Relatorios.module.css';

/** "Baixar CSV": baixa o arquivo da API com o token da sessão (ver arquivo.ts). */
export function BotaoCsv({ caminho, nome }: { caminho: string; nome: string }) {
  const avisos = useAvisos();
  const [baixando, setBaixando] = useState(false);
  async function baixar() {
    setBaixando(true);
    try {
      await baixarArquivo(caminho, nome);
    } catch (e) {
      avisos.erro(mensagemDeErro(e));
    } finally {
      setBaixando(false);
    }
  }
  return (
    <Botao variante="secundario" className={css.botaoCsv} onClick={() => void baixar()} carregando={baixando}>
      <IconeExtra nome="baixar" />
      Baixar CSV
    </Botao>
  );
}

export function ErroBloco({ mensagem, aoTentar }: { mensagem: ReactNode; aoTentar: () => void }) {
  return (
    <Aviso
      tipo="erro"
      acao={
        <Botao variante="secundario" onClick={aoTentar}>
          Tentar de novo
        </Botao>
      }
    >
      {mensagem}
    </Aviso>
  );
}

/** Selo "+13%" / "−40%" comparando com o período anterior. */
export function Variacao({ valor, titulo }: { valor: number | null; titulo: string }) {
  const v = textoVariacao(valor);
  const classe = v.tom === 'alta' ? css.variacaoAlta : v.tom === 'baixa' ? css.variacaoBaixa : css.variacaoIgual;
  return (
    <span className={`${css.variacao} ${classe}`} title={titulo}>
      {v.tom === 'alta' ? '▲ ' : v.tom === 'baixa' ? '▼ ' : ''}
      {v.texto}
    </span>
  );
}
