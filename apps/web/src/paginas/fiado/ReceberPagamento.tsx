import { useCallback, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { api, ErroApi, mensagemDeErro } from '../../api/cliente.ts';
import type { Cliente, SaldoCliente } from '../../api/tipos.ts';
import { Botao, BotaoLink, CabecalhoPagina, Campo, CampoDinheiro, Icone, Modal, useAvisos } from '../../componentes/index.ts';
import { formatarDinheiro } from '../../formatos.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { CampoQuando, Segmento } from './CampoQuando.tsx';
import { avisoPagamentoAcimaDaDivida, descreverSaldo, FORMAS_PAGAMENTO_FIADO, instanteDaLoja, rotuloForma } from './logica.ts';
import { SeletorCliente } from './SeletorCliente.tsx';
import css from './fiado.module.css';

interface Recebido {
  cliente: Cliente;
  valor: number;
  forma: string;
  saldoDepois: number;
}

/** Rota /fiado/pagamento — receber pagamento do fiado. Aceita ?cliente=<id>. */
export function PaginaReceberPagamento() {
  const [params, setParams] = useSearchParams();
  const avisos = useAvisos();
  const saldosConsulta = useConsulta<SaldoCliente[]>('/api/fiado/saldos');
  const saldos = useMemo(() => new Map((saldosConsulta.dados ?? []).map((s) => [s.clienteId, s.saldoCentavos])), [saldosConsulta.dados]);

  const [cliente, setCliente] = useState<Cliente | null>(null);
  const [valor, setValor] = useState<number | null>(null);
  const [forma, setForma] = useState<string>('');
  const [descricao, setDescricao] = useState('');
  const [quando, setQuando] = useState<string | null>(null);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  const [ultimo, setUltimo] = useState<Recebido | null>(null);
  /** Pergunta "vira crédito?" aberta (pagamento maior que a dívida). */
  const [confirmacao, setConfirmacao] = useState<string | null>(null);

  const saldo = cliente ? (saldos.get(cliente.id) ?? 0) : 0;

  const escolher = useCallback(
    (c: Cliente | null) => {
      setCliente(c);
      // ?cliente= só vale para a primeira escolha; depois some da URL (senão "Receber outro" traria o mesmo de volta).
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
    if (c) setTimeout(() => document.getElementById('valor-pagamento')?.focus(), 0);
      setValor(null);
      setErros((e) => ({ ...e, cliente: '', valorCentavos: '' }));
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
    if (valor === null || valor <= 0) novos.valorCentavos = 'Informe quanto o cliente pagou';
    if (!forma) novos.formaPagamento = 'Escolha a forma de pagamento';
    const ocorridoEm = quando === null ? undefined : instanteDaLoja(quando);
    if (ocorridoEm === null) novos.ocorridoEm = 'Informe a data e a hora';
    else if (ocorridoEm && Date.parse(ocorridoEm) > Date.now() + 60_000) novos.ocorridoEm = 'A data não pode ser no futuro';
    setErros(novos);
    if (Object.keys(novos).length || !cliente || valor === null) return;

    const pergunta = avisoPagamentoAcimaDaDivida(saldo, valor);
    if (pergunta) {
      setConfirmacao(pergunta);
      return;
    }
    await enviar(ocorridoEm ?? undefined);
  }

  async function enviar(ocorridoEm: string | undefined) {
    if (!cliente || valor === null) return;
    setConfirmacao(null);
    setSalvando(true);
    try {
      await api('POST', `/api/clientes/${cliente.id}/lancamentos`, {
        tipo: 'PAGAMENTO',
        valorCentavos: valor,
        formaPagamento: forma,
        descricao: descricao.trim() || undefined,
        ocorridoEm,
      });
      setUltimo({ cliente, valor, forma, saldoDepois: saldo - valor });
      saldosConsulta.recarregar();
      avisos.sucesso('Pagamento recebido');
    } catch (x) {
      if (x instanceof ErroApi) setErros(x.porCampo());
      avisos.erro(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  function receberOutro() {
    setUltimo(null);
    setCliente(null);
    setValor(null);
    setForma('');
    setDescricao('');
    setErros({});
  }

  return (
    <>
      <CabecalhoPagina titulo="Receber pagamento" subtitulo="Cliente pagou o fiado (tudo ou uma parte)." voltarPara="/fiado" />

      <div className={css.coluna}>
        {ultimo ? (
          <section className="painel" role="status">
            <div className="painel__cabecalho">
              <h2 className={`painel__titulo ${css.sucessoTitulo}`}>
                <Icone nome="certo" /> Pagamento recebido
              </h2>
              <span className="selo selo--ok">{rotuloForma(ultimo.forma)}</span>
            </div>
            <div className="painel__corpo">
              <div className={css.sucessoValor}>{formatarDinheiro(ultimo.valor)}</div>
              <p className={css.sucessoDetalhe}>
                de <strong>{ultimo.cliente.nome}</strong>
                <br />
                Saldo agora:{' '}
                <strong className={ultimo.saldoDepois > 0 ? 'texto-divida numero' : 'texto-ok numero'}>{descreverSaldo(ultimo.saldoDepois)}</strong>
              </p>
            </div>
            <div className={`${css.rodapePainel} ${css.rodapePainelEsquerda}`}>
              <Botao icone="mais" onClick={receberOutro} autoFocus>
                Receber outro
              </Botao>
              <BotaoLink variante="secundario" para={`/clientes/${ultimo.cliente.id}`}>
                Ver extrato do cliente
              </BotaoLink>
            </div>
          </section>
        ) : (
          <form className="painel" onSubmit={salvar} noValidate>
            <div className="painel__cabecalho">
              <h2 className="painel__titulo">Dados do pagamento</h2>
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
                    <div className={`${css.saldoValor} ${saldo > 0 ? 'texto-divida' : 'texto-ok'}`}>{formatarDinheiro(Math.abs(saldo))}</div>
                    <div className="texto-suave">{descreverSaldo(saldo)}</div>
                  </div>
                  {saldo > 0 && (
                    <Botao
                      variante="secundario"
                      icone="certo"
                      onClick={() => {
                        setValor(saldo);
                        limparErro('valorCentavos');
                      }}
                    >
                      Pagou tudo
                    </Botao>
                  )}
                </div>
              )}
              <CampoDinheiro
                id="valor-pagamento"
                rotulo="Valor pago"
                valor={valor}
                aoMudar={(v) => {
                  setValor(v);
                  limparErro('valorCentavos');
                }}
                erro={erros.valorCentavos}
                required
                dica={valor !== null && saldo > 0 && valor < saldo ? `Fica devendo ${formatarDinheiro(saldo - valor)}` : undefined}
              />
              <div>
                <fieldset className={css.segmentos} aria-describedby={erros.formaPagamento ? 'erro-forma' : undefined}>
                  <legend>Forma de pagamento</legend>
                  {FORMAS_PAGAMENTO_FIADO.map((f) => (
                    <Segmento
                      key={f.valor}
                      ativo={forma === f.valor}
                      onClick={() => {
                        setForma(f.valor);
                        limparErro('formaPagamento');
                      }}
                    >
                      {f.rotulo}
                    </Segmento>
                  ))}
                </fieldset>
                {erros.formaPagamento && (
                  <p className="campo__mensagem-erro" id="erro-forma" role="alert">
                    {erros.formaPagamento}
                  </p>
                )}
              </div>
              <Campo
                rotulo="Observação"
                placeholder="Opcional"
                value={descricao}
                maxLength={500}
                onChange={(e) => {
                  setDescricao(e.target.value);
                  limparErro('descricao');
                }}
                erro={erros.descricao}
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
              <Botao type="submit" icone="dinheiro" carregando={salvando}>
                Receber pagamento
              </Botao>
            </div>
          </form>
        )}
      </div>

      <Modal
        aberto={confirmacao !== null}
        titulo="Pagamento maior que a dívida"
        aoFechar={() => setConfirmacao(null)}
        rodape={
          <>
            <Botao variante="secundario" onClick={() => setConfirmacao(null)}>
              Corrigir valor
            </Botao>
            <Botao
              icone="certo"
              carregando={salvando}
              data-autofoco
              onClick={() => void enviar(quando === null ? undefined : (instanteDaLoja(quando) ?? undefined))}
            >
              Confirmar
            </Botao>
          </>
        }
      >
        <p>{confirmacao}</p>
      </Modal>
    </>
  );
}
