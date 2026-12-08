import { useEffect, useState, type FormEvent } from 'react';
import { api, ErroApi, mensagemDeErro } from '../../api/cliente.ts';
import { Aviso, Botao, useAvisos } from '../../componentes/index.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { CamposFiscais } from './CamposFiscais.tsx';
import { corpoFiscal, formFiscal, textoFaltando, type FormFiscal } from './logica.ts';
import type { FiscalProduto } from './tipos.ts';
import f from './Fiscal.module.css';

/**
 * Painel "Nota fiscal" na ficha do produto (/produtos/:id): NCM, CFOP, CSOSN/CST e origem do produto.
 * Vazio = vale o da categoria. Só ADMIN altera (fiscal.configurar); os outros só veem o que falta.
 */
export function DadosFiscaisProduto({ produtoId }: { produtoId: string }) {
  const { pode } = useSessao();
  const avisos = useAvisos();
  const consulta = useConsulta<FiscalProduto>(`/api/fiscal/produtos/${encodeURIComponent(produtoId)}`);
  const [form, setForm] = useState<FormFiscal>(formFiscal(null));
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  useEffect(() => {
    if (consulta.dados) setForm(formFiscal(consulta.dados.produto));
  }, [consulta.dados]);

  const d = consulta.dados;
  const podeEditar = pode('fiscal.configurar');

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErros({});
    try {
      await api('PUT', `/api/fiscal/produtos/${encodeURIComponent(produtoId)}`, corpoFiscal(form));
      avisos.sucesso('Dados fiscais salvos');
      consulta.recarregar();
    } catch (x) {
      if (x instanceof ErroApi) setErros(x.porCampo());
      avisos.erro(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form className={`painel ${f.painelProduto}`} onSubmit={salvar} noValidate>
      <div className="painel__cabecalho">
        <h2 className="painel__titulo">Nota fiscal (NFC-e)</h2>
        {d && (d.faltando.length ? <span className="selo selo--alerta">Incompleto</span> : <span className="selo selo--ok">Completo</span>)}
      </div>
      <div className="painel__corpo formulario">
        {consulta.erro && <Aviso tipo="erro">{consulta.erro}</Aviso>}
        {d && (
          <>
            <p className="texto-suave">
              {d.categoria ? `Vazio = usa o código da categoria "${d.categoria.nome}".` : 'Produto sem categoria: preencha todos os códigos aqui.'}{' '}
              Quem define os códigos é o contador. {textoFaltando(d.faltando)}
            </p>
            {podeEditar ? (
              <>
                <CamposFiscais form={form} aoMudar={setForm} herdado={d.categoria?.fiscal ?? null} erros={erros} />
                <div className="botoes">
                  <Botao type="submit" variante="secundario" carregando={salvando}>
                    Salvar dados fiscais
                  </Botao>
                </div>
              </>
            ) : (
              <p>
                NCM {d.efetivo.ncm ?? '—'} · CFOP {d.efetivo.cfop ?? '—'} · CSOSN/CST {d.efetivo.situacaoTributaria ?? '—'} · origem{' '}
                {d.efetivo.origem ?? '—'}
              </p>
            )}
          </>
        )}
      </div>
    </form>
  );
}
