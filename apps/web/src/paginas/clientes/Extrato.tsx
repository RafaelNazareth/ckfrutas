import { useState } from 'react';
import { comQuery } from '../../api/cliente.ts';
import type { Cliente } from '../../api/tipos.ts';
import { AreaTexto, Aviso, Botao, Carregando, Modal, useAvisos } from '../../componentes/index.ts';
import { formatarDataHora, formatarDinheiro, hojeNaLoja } from '../../formatos.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { descreverPeriodo, diaMes, linkWhatsApp, NOME_LOJA, outraSemana, textoDoLancamento, textoWhatsApp, valorComSinal, type Extrato } from '../fiado/logica.ts';
import css from '../fiado/fiado.module.css';

/** Copia para a área de transferência; sem permissão/HTTPS tenta o jeito antigo. */
async function copiarTexto(texto: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(texto);
      return true;
    }
  } catch {
    /* tenta o jeito antigo abaixo */
  }
  try {
    const area = document.createElement('textarea');
    area.value = texto;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export interface PropsExtrato {
  cliente: Cliente;
  /** Qualquer data da semana ("AAAA-MM-DD"); null = semana atual. */
  semana: string | null;
  aoMudarSemana: (data: string | null) => void;
}

/**
 * Extrato semanal (terça a segunda): saldo anterior + entregas − pagamentos = total a pagar.
 * "Imprimir / salvar PDF" usa o @media print de fiado.module.css (só a folha aparece).
 */
export function ExtratoSemanal({ cliente, semana, aoMudarSemana }: PropsExtrato) {
  const avisos = useAvisos();
  const hoje = hojeNaLoja();
  const { dados: e, erro, carregando, recarregar } = useConsulta<Extrato>(comQuery(`/api/clientes/${cliente.id}/extrato`, { data: semana ?? hoje }));
  const [textoManual, setTextoManual] = useState<string | null>(null);

  if (erro)
    return (
      <Aviso tipo="erro" acao={<Botao variante="secundario" onClick={recarregar}>Tentar de novo</Botao>}>
        {erro}
      </Aviso>
    );
  if (!e) return <Carregando texto="Montando o extrato…" />;

  const atual = hoje >= e.ciclo.inicio && hoje < e.ciclo.fimExclusivo;
  const futura = e.ciclo.inicio > hoje;
  const texto = textoWhatsApp({ ...e, cliente: { ...e.cliente, nome: cliente.nome } });

  async function copiar() {
    if (await copiarTexto(texto)) avisos.sucesso('Texto copiado. Cole no WhatsApp do cliente.');
    else setTextoManual(texto);
  }

  return (
    <section aria-label="Extrato da semana" className={`painel ${css.painelExtrato}`}>
      <div className={`painel__cabecalho ${css.cabecalhoExtrato} ${css.naoImprimir}`}>
        <div>
          <h2 className="painel__titulo">{atual ? 'Extrato desta semana' : 'Extrato semanal'}</h2>
          <div className={css.navSemanaSub}>
            {descreverPeriodo(e.ciclo)} · <span className={`selo ${atual ? 'selo--alerta' : ''}`}>{atual ? 'Em andamento' : futura ? 'Futura' : 'Fechada'}</span>
            {carregando && <span className="texto-suave"> …</span>}
          </div>
        </div>
        <div className={css.navSemana}>
          {!atual && (
            <Botao variante="discreto" onClick={() => aoMudarSemana(null)}>
              Esta semana
            </Botao>
          )}
          <Botao variante="secundario" icone="voltar" onClick={() => aoMudarSemana(outraSemana(e.ciclo.inicio, -1))}>
            Anterior
          </Botao>
          <Botao variante="secundario" disabled={atual || futura} onClick={() => aoMudarSemana(outraSemana(e.ciclo.inicio, 1))}>
            Próxima
          </Botao>
        </div>
      </div>

      <article className={css.folha}>
        <header className={css.folhaCabecalho}>
          <div className={css.folhaLoja}>{NOME_LOJA}</div>
          <div>
            <strong>Extrato semanal</strong> · {cliente.nome}
          </div>
          <div>
            Semana de {descreverPeriodo(e.ciclo)} (entregas de terça a domingo, pagamento na segunda {diaMes(e.ciclo.diaPagamento)})
          </div>
        </header>

        <table className={css.folhaLinhas}>
          <thead>
            <tr>
              <th className={css.dia}>Dia</th>
              <th>Descrição</th>
              <th className={css.valor}>Valor</th>
            </tr>
          </thead>
          <tbody>
            <tr className={css.linhaSaldoAnterior}>
              <td className={css.dia}>{diaMes(e.ciclo.inicio)}</td>
              <td>Saldo anterior</td>
              <td className={css.valor}>{formatarDinheiro(e.saldoAnterior)}</td>
            </tr>
            {e.lancamentos.map((l) => {
              const v = valorComSinal(l);
              return (
                <tr key={l.id}>
                  <td className={css.dia} title={formatarDataHora(l.ocorridoEm)}>
                    {diaMes(l.ocorridoEm)}
                  </td>
                  <td>{textoDoLancamento(l)}</td>
                  <td className={`${css.valor}${v < 0 ? ` ${css.credito}` : ''}`}>
                    {v < 0 ? '− ' : ''}
                    {formatarDinheiro(Math.abs(v))}
                  </td>
                </tr>
              );
            })}
            {e.lancamentos.length === 0 && (
              <tr>
                <td />
                <td className="texto-suave" colSpan={2}>
                  Sem entregas nem pagamentos nesta semana.
                </td>
              </tr>
            )}
          </tbody>
        </table>

        <div className={css.resumo}>
          <div>
            <span>Saldo anterior</span>
            <span className="numero">{formatarDinheiro(e.saldoAnterior)}</span>
          </div>
          <div>
            <span>+ Entregas da semana</span>
            <span className="numero">{formatarDinheiro(e.totalDebitos)}</span>
          </div>
          <div>
            <span>− Pagamentos</span>
            <span className="numero">{formatarDinheiro(e.totalCreditos)}</span>
          </div>
          <div className={css.total}>
            <span>{e.saldoFinal >= 0 ? 'Total a pagar' : 'Crédito'}</span>
            <span className={`numero${e.saldoFinal > 0 ? ` ${css.totalDivida}` : ''}`}>{formatarDinheiro(Math.abs(e.saldoFinal))}</span>
          </div>
        </div>
        <p className={css.rodapeFolha}>
          {atual ? 'Semana em andamento: valores até agora.' : 'Semana fechada.'} Gerado em {formatarDataHora(new Date())}. Este extrato não é nota fiscal.
        </p>
      </article>

      <div className={`${css.rodapePainel} ${css.naoImprimir}`}>
        <a className="botao botao--discreto" href={linkWhatsApp(texto, cliente.telefone)} target="_blank" rel="noreferrer">
          Abrir no WhatsApp
        </a>
        <Botao variante="secundario" onClick={copiar}>
          Copiar texto para WhatsApp
        </Botao>
        <Botao icone="lista" onClick={() => window.print()}>
          Imprimir / salvar PDF
        </Botao>
      </div>

      <Modal aberto={textoManual !== null} titulo="Copie o texto" aoFechar={() => setTextoManual(null)} rodape={<Botao onClick={() => setTextoManual(null)}>Fechar</Botao>}>
        <p>Não deu para copiar sozinho. Selecione o texto abaixo e copie (Ctrl+C ou segure o dedo).</p>
        <AreaTexto rotulo="Texto do extrato" value={textoManual ?? ''} readOnly rows={12} onFocus={(ev) => ev.currentTarget.select()} />
      </Modal>
    </section>
  );
}
