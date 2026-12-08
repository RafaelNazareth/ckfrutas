import { useState } from 'react';
import type { Acao, Perfil } from '@frutas/dominio';
import { api, mensagemDeErro } from '../../api/cliente.ts';
import { Aviso, Botao, Carregando, useAvisos } from '../../componentes/index.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { NOME_PERFIL } from './logica.ts';
import css from './Usuarios.module.css';

interface LinhaPermissao {
  acao: Acao;
  descricao: string;
  ajustavel: boolean;
  padrao: Record<Perfil, boolean>;
  efetivo: Record<Perfil, boolean>;
}

const AJUSTAVEIS: readonly Perfil[] = ['OPERADOR', 'CONSULTA'];

/**
 * O que cada perfil pode fazer, ajustável pela ADMIN (doc 32 item G). As linhas travadas foram confirmadas pela
 * loja (ex.: só a dona altera produto e preço). A mudança vale na hora para quem entrar ou recarregar a página.
 */
export function MatrizPermissoes() {
  const avisos = useAvisos();
  const { dados, erro, carregando, recarregar } = useConsulta<{ acoes: LinhaPermissao[] }>('/api/permissoes');
  const [salvando, setSalvando] = useState<string | null>(null);

  async function mudar(perfil: Perfil, linha: LinhaPermissao, permitido: boolean | null) {
    const chave = `${perfil}:${linha.acao}`;
    setSalvando(chave);
    try {
      await api('PUT', '/api/permissoes', { perfil, acao: linha.acao, permitido });
      avisos.sucesso(`${NOME_PERFIL[perfil]}: “${linha.descricao}” ${permitido === null ? 'voltou ao padrão' : permitido ? 'liberado' : 'bloqueado'}.`);
      recarregar();
    } catch (e) {
      avisos.erro(mensagemDeErro(e));
    } finally {
      setSalvando(null);
    }
  }

  if (carregando && !dados) return <Carregando texto="Buscando permissões…" />;
  if (erro) return <Aviso tipo="erro" acao={<Botao variante="discreto" onClick={recarregar}>Tentar de novo</Botao>}>{erro}</Aviso>;
  if (!dados) return null;

  return (
    <div className={css.tabelaPermissoes}>
      <table>
        <thead>
          <tr>
            <th scope="col">O que</th>
            <th scope="col">{NOME_PERFIL.ADMIN}</th>
            {AJUSTAVEIS.map((p) => (
              <th key={p} scope="col">{NOME_PERFIL[p]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {dados.acoes.map((l) => (
            <tr key={l.acao}>
              <th scope="row">
                {l.descricao}
                {!l.ajustavel && <span className="texto-suave"> (confirmado pela loja)</span>}
              </th>
              <td>{l.efetivo.ADMIN ? 'Sim' : 'Não'}</td>
              {AJUSTAVEIS.map((p) => {
                const mudado = l.efetivo[p] !== l.padrao[p];
                return (
                  <td key={p}>
                    <label className={css.marcarPermissao}>
                      <input
                        type="checkbox"
                        checked={l.efetivo[p]}
                        disabled={!l.ajustavel || salvando !== null}
                        onChange={(e) => void mudar(p, l, e.target.checked)}
                        aria-label={`${NOME_PERFIL[p]}: ${l.descricao}`}
                      />
                      {mudado && (
                        <button type="button" className={css.voltarPadrao} onClick={() => void mudar(p, l, null)} disabled={salvando !== null}>
                          padrão
                        </button>
                      )}
                    </label>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
