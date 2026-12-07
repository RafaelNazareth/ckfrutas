import { useState, type FormEvent } from 'react';
import { api, ErroApi, mensagemDeErro } from '../../api/cliente.ts';
import type { Cliente } from '../../api/tipos.ts';
import { AreaTexto, Botao, Campo, Selecao, useAvisos } from '../../componentes/index.ts';
import { Segmento } from '../fiado/CampoQuando.tsx';
import css from '../fiado/fiado.module.css';
import {
  cicloPadrao,
  corpoCliente,
  traduzirErroCampo,
  validarCliente,
  valoresDoCliente,
  valoresVazios,
  type ValoresCliente,
} from './formCliente.ts';

const CICLOS = [
  { valor: 'SEMANAL', rotulo: 'Semanal (extrato na segunda)' },
  { valor: 'A_VISTA', rotulo: 'À vista' },
] as const;

export interface PropsFormCliente {
  /** Sem cliente: cadastro novo (POST). Com cliente: edição (PATCH). */
  cliente?: Cliente;
  aoSalvar: (id: string) => void;
  aoCancelar?: () => void;
}

export function FormCliente({ cliente, aoSalvar, aoCancelar }: PropsFormCliente) {
  const avisos = useAvisos();
  const [v, setV] = useState<ValoresCliente>(() => (cliente ? valoresDoCliente(cliente) : valoresVazios()));
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);

  const mudar = <K extends keyof ValoresCliente>(campo: K, valor: ValoresCliente[K]) => {
    setV((a) => ({ ...a, [campo]: valor }));
    if (erros[campo]) setErros((e) => ({ ...e, [campo]: '' }));
  };

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const locais = validarCliente(v);
    setErros(locais);
    if (Object.keys(locais).length) return;
    const corpo = corpoCliente(v, cliente);
    if (cliente && Object.keys(corpo).length === 0) {
      aoSalvar(cliente.id);
      return;
    }
    setSalvando(true);
    try {
      if (cliente) {
        await api('PATCH', `/api/clientes/${cliente.id}`, corpo);
        avisos.sucesso('Cliente salvo');
        aoSalvar(cliente.id);
      } else {
        const { id } = await api<{ id: string }>('POST', '/api/clientes', corpo);
        avisos.sucesso('Cliente cadastrado');
        aoSalvar(id);
      }
    } catch (x) {
      if (x instanceof ErroApi) {
        const porCampo = x.porCampo();
        setErros(Object.fromEntries(Object.entries(porCampo).map(([c, m]) => [c, traduzirErroCampo(c, m)])));
      }
      avisos.erro(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form className={`painel ${css.estreito}`} onSubmit={salvar} noValidate>
      <div className="painel__cabecalho">
        <h2 className="painel__titulo">{cliente ? 'Editar dados do cliente' : 'Dados do cliente'}</h2>
      </div>
      <div className="painel__corpo formulario">
        <Campo rotulo="Nome" value={v.nome} onChange={(e) => mudar('nome', e.target.value)} erro={erros.nome} required maxLength={120} autoFocus={!cliente} />
        <div>
          <fieldset className={css.segmentos}>
            <legend>Tipo</legend>
            {(['ATACADO', 'VAREJO'] as const).map((t) => (
              <Segmento
                key={t}
                ativo={v.tipo === t}
                onClick={() => {
                  // Trocar o tipo ajusta o ciclo para o padrão do tipo.
                  setV((a) => ({ ...a, tipo: t, cicloCobranca: a.tipo === t ? a.cicloCobranca : cicloPadrao(t) }));
                }}
              >
                {t === 'ATACADO' ? 'Atacado' : 'Varejo'}
              </Segmento>
            ))}
          </fieldset>
          {erros.tipo && <p className="campo__mensagem-erro">{erros.tipo}</p>}
        </div>
        <div className="formulario__linha">
          <Campo rotulo="Responsável" value={v.responsavel} onChange={(e) => mudar('responsavel', e.target.value)} erro={erros.responsavel} maxLength={120} dica="Quem recebe/paga (opcional)." />
          <Campo rotulo="Telefone / WhatsApp" type="tel" inputMode="tel" value={v.telefone} onChange={(e) => mudar('telefone', e.target.value)} erro={erros.telefone} maxLength={30} placeholder="(11) 98888-7777" />
        </div>
        <div className="formulario__linha">
          <Campo rotulo="CPF / CNPJ" value={v.documento} onChange={(e) => mudar('documento', e.target.value)} erro={erros.documento} maxLength={20} />
          <Selecao rotulo="Cobrança" opcoes={CICLOS} value={v.cicloCobranca} onChange={(e) => mudar('cicloCobranca', e.target.value as ValoresCliente['cicloCobranca'])} erro={erros.cicloCobranca} />
        </div>
        <Campo rotulo="Endereço de entrega" value={v.endereco} onChange={(e) => mudar('endereco', e.target.value)} erro={erros.endereco} maxLength={300} />
        <AreaTexto rotulo="Observação" value={v.observacao} onChange={(e) => mudar('observacao', e.target.value)} erro={erros.observacao} maxLength={1000} />
      </div>
      <div className={css.rodapePainel}>
        {aoCancelar && (
          <Botao variante="discreto" onClick={aoCancelar}>
            Cancelar
          </Botao>
        )}
        <Botao type="submit" carregando={salvando}>
          {cliente ? 'Salvar cliente' : 'Cadastrar cliente'}
        </Botao>
      </div>
    </form>
  );
}
