import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { AMBIENTES_FISCAIS, ROTULO_AMBIENTE } from '@frutas/dominio';
import { api, ErroApi, mensagemDeErro } from '../../api/cliente.ts';
import { Aviso, Botao, CabecalhoPagina, Campo, Carregando, Icone, Selecao, useAvisos } from '../../componentes/index.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { formatarDataHora } from '../../formatos.ts';
import { CamposFiscais } from './CamposFiscais.tsx';
import { corpoConfig, corpoFiscal, formConfig, formFiscal, OPCOES_CRT, type FormConfig, type FormFiscal } from './logica.ts';
import { FaixaModoTeste } from './NotasFiscais.tsx';
import type { CategoriaFiscal, ConfiguracaoFiscalApi } from './tipos.ts';
import f from './Fiscal.module.css';

/** Rota /notas/configuracao — só ADMIN (fiscal.configurar). Checklist do que falta (doc 31) + dados da loja + categorias. */
export function PaginaConfiguracaoFiscal() {
  const config = useConsulta<ConfiguracaoFiscalApi>('/api/fiscal/configuracao');
  const categorias = useConsulta<CategoriaFiscal[]>('/api/fiscal/categorias');
  const c = config.dados;

  return (
    <section className={f.pagina}>
      <CabecalhoPagina titulo="Configuração fiscal" subtitulo="NFC-e (modelo 65) · SEFAZ-SP" voltarPara="/notas" />
      {config.erro && <Aviso tipo="erro">{config.erro}</Aviso>}
      {config.carregando && !c && <Carregando />}
      {c && (
        <>
          {c.emissor.simulado && <FaixaModoTeste />}
          {!c.emissor.simulado && c.ambiente === 'PRODUCAO' && <Aviso tipo="sucesso">Emitindo NFC-e de verdade (produção).</Aviso>}
          <Checklist c={c} />
          <FormularioLoja key={c.atualizadaEm} c={c} aoSalvar={config.recarregar} />
          <div className="painel">
            <div className="painel__cabecalho">
              <h2 className="painel__titulo">Códigos fiscais por categoria</h2>
            </div>
            <div className="painel__corpo">
              <p className={f.dica}>
                Valem para todos os produtos da categoria. No cadastro de cada produto dá para trocar um código só dele.
                Quem define os códigos é o contador: nada vem preenchido.
              </p>
              {categorias.erro && <Aviso tipo="erro">{categorias.erro}</Aviso>}
              {categorias.dados?.length === 0 && <p>Nenhuma categoria cadastrada.</p>}
              {categorias.dados?.map((cat) => (
                <CategoriaFiscalForm key={cat.id} cat={cat} aoSalvar={config.recarregar} />
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function Checklist({ c }: { c: ConfiguracaoFiscalApi }) {
  const prontos = c.checklist.filter((i) => i.ok).length;
  return (
    <div className="painel">
      <div className="painel__cabecalho">
        <h2 className="painel__titulo">
          O que falta para emitir de verdade ({prontos}/{c.checklist.length})
        </h2>
      </div>
      <div className="painel__corpo">
        <ul className={f.checklist}>
          {c.checklist.map((i) => (
            <li key={i.chave}>
              <span className={i.ok ? f.ok : f.falta}>
                <Icone nome={i.ok ? 'certo' : 'alerta'} tamanho={20} />
              </span>
              <div>
                <p>
                  <strong>{i.texto}</strong>
                </p>
                <p className={f.dica}>{i.dica}</p>
                {i.chave === 'produtos' && c.produtosSemDadosFiscais.length > 0 && (
                  <ul className={f.listaProdutos}>
                    {c.produtosSemDadosFiscais.slice(0, 8).map((p) => (
                      <li key={p.id}>
                        <Link to={`/produtos/${p.id}`}>
                          {p.codigoCurto ?? ''} {p.nome}
                        </Link>{' '}
                        — falta {p.faltando.join(', ')}
                      </li>
                    ))}
                    {c.produtosSemDadosFiscais.length > 8 && <li>e mais {c.produtosSemDadosFiscais.length - 8}</li>}
                  </ul>
                )}
              </div>
            </li>
          ))}
        </ul>
        <p className={f.dica}>
          Lista completa, perguntas para o contador e como ligar o provedor: doc 31 (docs/analise/31) e docs/DEPLOY.md §Nota fiscal.
          Emissor no servidor: <strong>{c.emissor.nome}</strong>
          {c.emissor.simulado ? ' (simulado)' : ''} · notas saem em: <strong>{ROTULO_AMBIENTE[c.ambienteEfetivo]}</strong>.
        </p>
      </div>
    </div>
  );
}

function FormularioLoja({ c, aoSalvar }: { c: ConfiguracaoFiscalApi; aoSalvar: () => void }) {
  const avisos = useAvisos();
  const [form, setForm] = useState<FormConfig>(() => formConfig(c));
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  const mudar = <K extends keyof FormConfig>(k: K, v: FormConfig[K]) => setForm((x) => ({ ...x, [k]: v }));

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErros({});
    try {
      await api('PUT', '/api/fiscal/configuracao', corpoConfig(form));
      avisos.sucesso('Configuração fiscal salva');
      aoSalvar();
    } catch (x) {
      if (x instanceof ErroApi) setErros(x.porCampo());
      avisos.erro(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form className="painel" onSubmit={salvar} noValidate>
      <div className="painel__cabecalho">
        <h2 className="painel__titulo">Dados da loja na nota</h2>
      </div>
      <div className="painel__corpo formulario">
        <Selecao
          rotulo="Ambiente"
          opcoes={AMBIENTES_FISCAIS.map((a) => ({ valor: a, rotulo: ROTULO_AMBIENTE[a] }))}
          value={form.ambiente}
          erro={erros.ambiente}
          dica={c.emissor.simulado ? 'Com o emissor de teste no servidor, toda nota sai como TESTE, seja qual for a escolha aqui.' : undefined}
          onChange={(e) => mudar('ambiente', e.target.value as FormConfig['ambiente'])}
        />
        <div className="formulario__linha">
          <Campo rotulo="CNPJ" value={form.cnpj} erro={erros.cnpj} maxLength={20} onChange={(e) => mudar('cnpj', e.target.value)} />
          <Campo
            rotulo="Inscrição estadual (SP)"
            inputMode="numeric"
            value={form.inscricaoEstadual}
            erro={erros.inscricaoEstadual}
            maxLength={20}
            onChange={(e) => mudar('inscricaoEstadual', e.target.value)}
          />
        </div>
        <Campo rotulo="Razão social" value={form.razaoSocial} erro={erros.razaoSocial} maxLength={120} onChange={(e) => mudar('razaoSocial', e.target.value)} />
        <Selecao
          rotulo="Regime tributário (CRT)"
          vazio="Ainda não informado pelo contador"
          opcoes={OPCOES_CRT}
          value={form.crt}
          erro={erros.crt}
          onChange={(e) => mudar('crt', e.target.value)}
        />
        <div className="formulario__linha">
          <Campo rotulo="Série" inputMode="numeric" value={form.serie} erro={erros.serie} dica="1 a 889" onChange={(e) => mudar('serie', e.target.value)} />
          <Campo
            rotulo="Próximo número"
            inputMode="numeric"
            value={form.proximoNumero}
            erro={erros.proximoNumero}
            dica="Homologação/produção (o teste tem numeração própria)"
            onChange={(e) => mudar('proximoNumero', e.target.value)}
          />
          <Campo
            rotulo="Identificador do CSC"
            inputMode="numeric"
            value={form.cscId}
            erro={erros.cscId}
            dica={c.cscConfigurado ? 'Código CSC no servidor: configurado' : 'Código CSC no servidor: falta (FISCAL_CSC)'}
            onChange={(e) => mudar('cscId', e.target.value)}
          />
        </div>
        <p className={f.dica}>
          O código CSC e o certificado A1 não são digitados aqui: ficam guardados só no servidor. Certificado:{' '}
          {c.certificadoConfigurado ? 'configurado' : 'não configurado'}.
          {c.atualizadaPorNome && ` Última alteração: ${c.atualizadaPorNome}, ${formatarDataHora(c.atualizadaEm)}.`}
        </p>
        <div className="botoes">
          <Botao type="submit" carregando={salvando}>
            Salvar configuração
          </Botao>
        </div>
      </div>
    </form>
  );
}

function CategoriaFiscalForm({ cat, aoSalvar }: { cat: CategoriaFiscal; aoSalvar: () => void }) {
  const avisos = useAvisos();
  const [form, setForm] = useState<FormFiscal>(() => formFiscal(cat.fiscal));
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => setForm(formFiscal(cat.fiscal)), [cat.fiscal]);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErro(null);
    try {
      await api('PUT', `/api/fiscal/categorias/${cat.id}`, corpoFiscal(form));
      avisos.sucesso(`Códigos de "${cat.nome}" salvos`);
      aoSalvar();
    } catch (x) {
      setErro(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form className={f.categoria} onSubmit={salvar} noValidate>
      <h3>{cat.nome}</h3>
      <CamposFiscais form={form} aoMudar={setForm} />
      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      <div className="botoes">
        <Botao type="submit" variante="secundario" carregando={salvando}>
          Salvar {cat.nome}
        </Botao>
      </div>
    </form>
  );
}
