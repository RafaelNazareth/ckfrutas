import { useCallback, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { api, ErroApi, mensagemDeErro } from '../../api/cliente.ts';
import type { Cliente, SaldoCliente } from '../../api/tipos.ts';
import { Botao, BotaoLink, CabecalhoPagina, Campo, CampoDinheiro, Icone, useAvisos } from '../../componentes/index.ts';
import { formatarDataHora, formatarDinheiro } from '../../formatos.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { CampoQuando } from './CampoQuando.tsx';
import { descreverSaldo, instanteDaLoja } from './logica.ts';
import { SeletorCliente } from './SeletorCliente.tsx';
import css from './fiado.module.css';

interface Lancado {
  id: string;
  cliente: Cliente;
  valor: number;
  descricao: string;
  quando: string;
}

/** Rota /fiado/entrega — lançar entrega do atacado (débito). Fluxo rápido: salvar e lançar outra. Aceita ?cliente=<id>. */
export function PaginaLancarEntrega() {
  const [params, setParams] = useSearchParams();
  const avisos = useAvisos();
  const saldosConsulta = useConsulta<SaldoCliente[]>('/api/fiado/saldos');
  const saldos = useMemo(() => new Map((saldosConsulta.dados ?? []).map((s) => [s.clienteId, s.saldoCentavos])), [saldosConsulta.dados]);
  const [cliente, setCliente] = useState<Cliente | null>(null);
  const [valor, setValor] = useState<number | null>(null);
  const [descricao, setDescricao] = useState('');
  const [quando, setQuando] = useState<string | null>(null);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  const [ultimo, setUltimo] = useState<Lancado | null>(null);
  const [lancados, setLancados] = useState<Lancado[]>([]);

  const saldo = cliente ? (saldos.get(cliente.id) ?? 0) : 0;

  const escolher = useCallback(
    (c: Cliente | null) => {
      setCliente(c);
      // ?cliente= só vale para a primeira escolha; depois some da URL (senão "Lançar outra" traria o mesmo de volta).
      if (c && params.has('cliente')) {
        setParams(
          (p) => {
            p.delete('cliente');
            return p;
          },
          { replace: true },
        );
      }
      // Escolheu o cliente: cursor vai direto para o valor (fluxo rápido do balcão).
      if (c) setTimeout(() => document.getElementById('valor-entrega')?.focus(), 0);
      setErros((e) => ({ ...e, cliente: '' }));
    },
    [params, setParams],
  );

  /** Mudou o campo: o erro dele some. */
  function limparErro(campo: string) {
    setErros((e) => (e[campo] ? { ...e, [campo]: '' } : e));
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const novos: Record<string, string> = {};
    if (!cliente) novos.cliente = 'Escolha o cliente';
    if (valor === null || valor <= 0) novos.valorCentavos = 'Informe o valor da entrega';
    const ocorridoEm = quando === null ? undefined : instanteDaLoja(quando);
    if (ocorridoEm === null) novos.ocorridoEm = 'Informe a data e a hora';
    else if (ocorridoEm && Date.parse(ocorridoEm) > Date.now() + 60_000) novos.ocorridoEm = 'A data não pode ser no futuro';
    setErros(novos);
    if (Object.keys(novos).length || !cliente || valor === null) return;

    setSalvando(true);
    try {
      const corpo = { tipo: 'DEBITO', valorCentavos: valor, descricao: descricao.trim() || undefined, ocorridoEm };
      const { id } = await api<{ id: string }>('POST', `/api/clientes/${cliente.id}/lancamentos`, corpo);
      const feito: Lancado = { id, cliente, valor, descricao: descricao.trim(), quando: ocorridoEm ?? new Date().toISOString() };
      setUltimo(feito);
      setLancados((l) => [feito, ...l].slice(0, 20));
      saldosConsulta.recarregar();
      avisos.sucesso('Entrega lançada');
    } catch (x) {
      if (x instanceof ErroApi) setErros(x.porCampo());
      avisos.erro(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  function lancarOutra(mesmoCliente: boolean) {
    setUltimo(null);
    setValor(null);
    setDescricao('');
    setErros({});
    if (!mesmoCliente) setCliente(null);
    // `quando` continua: quem passa o caderno lança várias do mesmo dia.
  }

  return (
    <>
      <CabecalhoPagina titulo="Lançar entrega" subtitulo="Mercadoria que saiu fiado para o cliente." voltarPara="/fiado" />

      <div className={css.coluna}>
        {ultimo ? (
          <section className="painel" role="status">
            <div className="painel__cabecalho">
              <h2 className={`painel__titulo ${css.sucessoTitulo}`}>
                <Icone nome="certo" /> Entrega lançada
              </h2>
              <span className="selo selo--ok">Salvo</span>
            </div>
            <div className="painel__corpo">
              <div className={css.sucessoValor}>{formatarDinheiro(ultimo.valor)}</div>
              <p className={css.sucessoDetalhe}>
                para <strong>{ultimo.cliente.nome}</strong>
                {ultimo.descricao && <> · {ultimo.descricao}</>}
                <br />
                <span className="texto-suave">{formatarDataHora(ultimo.quando)}</span>
              </p>
            </div>
            <div className={`${css.rodapePainel} ${css.rodapePainelEsquerda}`}>
              <Botao icone="mais" onClick={() => lancarOutra(false)} autoFocus>
                Lançar outra
              </Botao>
              <Botao variante="secundario" onClick={() => lancarOutra(true)}>
                Outra para {ultimo.cliente.nome.split(' ')[0]}
              </Botao>
              <BotaoLink variante="discreto" para={`/clientes/${ultimo.cliente.id}`}>
                Ver extrato do cliente
              </BotaoLink>
            </div>
          </section>
        ) : (
          <form className="painel" onSubmit={salvar} noValidate>
            <div className="painel__cabecalho">
              <h2 className="painel__titulo">Dados da entrega</h2>
            </div>
            <div className="painel__corpo formulario">
              <SeletorCliente
                escolhido={cliente}
                aoEscolher={escolher}
                idInicial={params.get('cliente')}
                saldos={saldos}
                erro={erros.cliente}
                focar
              />
              {cliente && (
                <div className={css.saldoCaixa}>
                  <div>
                    <div className={css.saldoRotulo}>Saldo atual</div>
                    {saldosConsulta.carregando && !saldosConsulta.dados ? (
                      <div className="texto-suave">Carregando…</div>
                    ) : saldosConsulta.erro ? (
                      <div className="texto-suave">Não foi possível ver o saldo agora.</div>
                    ) : (
                      <>
                        <div className={`${css.saldoValor} ${saldo > 0 ? 'texto-divida' : 'texto-ok'}`}>{formatarDinheiro(Math.abs(saldo))}</div>
                        <div className="texto-suave">{descreverSaldo(saldo)}</div>
                      </>
                    )}
                  </div>
                </div>
              )}
              <CampoDinheiro
                id="valor-entrega"
                rotulo="Valor da entrega"
                valor={valor}
                aoMudar={(v) => {
                  setValor(v);
                  limparErro('valorCentavos');
                }}
                erro={erros.valorCentavos}
                required
                dica={valor !== null && valor > 0 && cliente && saldosConsulta.dados ? `Depois desta entrega: ${primeiraMinuscula(descreverSaldo(saldo + valor))}` : undefined}
              />
              <Campo
                rotulo="O que foi"
                placeholder="Ex.: 20 cx morango"
                value={descricao}
                maxLength={500}
                onChange={(e) => {
                  setDescricao(e.target.value);
                  limparErro('descricao');
                }}
                erro={erros.descricao}
                dica="Aparece no extrato do cliente."
              />
              <CampoQuando
                valor={quando}
                aoMudar={(v) => {
                  setQuando(v);
                  limparErro('ocorridoEm');
                }}
                erro={erros.ocorridoEm}
              />
            </div>
            <div className={css.rodapePainel}>
              <Botao type="submit" icone="caminhao" carregando={salvando}>
                Lançar entrega
              </Botao>
            </div>
          </form>
        )}

        {lancados.length > 0 && (
          <section className="painel">
            <div className="painel__cabecalho">
              <h2 className="painel__titulo">Lançadas agora</h2>
              <span className={css.contagem}>{lancados.length}</span>
            </div>
            <ul className={css.lista}>
              {lancados.map((l) => (
                <li key={l.id}>
                  <span className={css.listaTexto}>
                    <strong>{l.cliente.nome}</strong>
                    {l.descricao && <span className="texto-suave"> · {l.descricao}</span>}
                  </span>
                  <strong className="numero">{formatarDinheiro(l.valor)}</strong>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}

function primeiraMinuscula(texto: string): string {
  return texto.charAt(0).toLowerCase() + texto.slice(1);
}
