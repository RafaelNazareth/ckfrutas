import { useState } from 'react';
import { formatarChaveAcesso, ROTULO_STATUS_NOTA, STATUS_NOTA, type StatusNota } from '@frutas/dominio';
import { api, comQuery, mensagemDeErro } from '../../api/cliente.ts';
import { AreaTexto, Aviso, Botao, BotaoLink, CabecalhoPagina, Campo, Carregando, Modal, Selecao, Tabela, useAvisos } from '../../componentes/index.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { formatarDataHora, formatarDinheiro, hojeNaLoja } from '../../formatos.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { baixarArquivo } from '../relatorios/arquivo.ts';
import { montarDanfe, temDanfe, type Danfe } from './danfe.ts';
import { FolhaDanfe } from './FolhaDanfe.tsx';
import { classeSelo, inicioDoMes, mesDe, podeCancelar, podeReemitir } from './logica.ts';
import type { ListaNotas, NotaFiscal, ResumoNota, VendaSemNota } from './tipos.ts';
import f from './Fiscal.module.css';

/** Faixa fixa do modo de teste (doc 31): nenhuma nota tem valor fiscal enquanto o emissor for o simulado. */
export function FaixaModoTeste({ mostrarLink = false }: { mostrarLink?: boolean }) {
  return (
    <div className={f.faixaTeste} role="note">
      <div>
        <p>
          <strong>Modo de teste — notas SEM VALOR FISCAL.</strong> Nada é enviado à SEFAZ. A emissão de verdade só é ligada
          quando o contador passar regime tributário, inscrição estadual, certificado A1, CSC e os códigos dos produtos.
        </p>
        {mostrarLink && (
          <p>
            Veja o que falta em <BotaoLink para="/notas/configuracao" variante="discreto">Configuração fiscal</BotaoLink>
          </p>
        )}
      </div>
    </div>
  );
}

/** Rota /notas — lista de NFC-e, status, reemitir, cancelar, exportar o mês para o contador. */
export function PaginaNotasFiscais() {
  const { pode } = useSessao();
  const avisos = useAvisos();
  const hoje = hojeNaLoja();
  const [de, setDe] = useState(inicioDoMes(hoje));
  const [ate, setAte] = useState(hoje);
  const [status, setStatus] = useState<StatusNota | ''>('');
  const lista = useConsulta<ListaNotas>(comQuery('/api/fiscal/notas', { de, ate, status: status || null }));
  const semNota = useConsulta<{ vendas: VendaSemNota[] }>(comQuery('/api/fiscal/vendas-sem-nota', { de, ate }));
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [cancelando, setCancelando] = useState<ResumoNota | null>(null);
  const [danfe, setDanfe] = useState<Danfe | null>(null);

  function recarregar() {
    lista.recarregar();
    semNota.recarregar();
  }

  async function emitir(vendaId: string, notaId: string | null) {
    setOcupado(vendaId);
    try {
      const n = notaId
        ? await api<NotaFiscal>('POST', `/api/fiscal/notas/${notaId}/reemitir`)
        : await api<NotaFiscal>('POST', '/api/fiscal/notas', { vendaId });
      if (n.status === 'AUTORIZADA') avisos.sucesso(`Nota nº ${n.numero} autorizada${n.semValorFiscal ? ' (teste, sem valor fiscal)' : ''}`);
      else avisos.erro(`Nota ${n.statusRotulo.toLowerCase()}: ${n.mensagem ?? 'tente de novo'}`);
      recarregar();
    } catch (e) {
      avisos.erro(mensagemDeErro(e));
    } finally {
      setOcupado(null);
    }
  }

  async function imprimir(id: string) {
    setOcupado(id);
    try {
      const n = await api<NotaFiscal>('GET', `/api/fiscal/notas/${id}`);
      setDanfe(montarDanfe(n));
      setTimeout(() => window.print(), 50);
    } catch (e) {
      avisos.erro(mensagemDeErro(e));
    } finally {
      setOcupado(null);
    }
  }

  async function exportar(tipo: 'csv' | 'zip') {
    try {
      const mes = mesDe(ate);
      await baixarArquivo(comQuery(`/api/fiscal/exportacao.${tipo}`, { mes }), `notas-fiscais-${mes}.${tipo}`);
    } catch (e) {
      avisos.erro(mensagemDeErro(e));
    }
  }

  const dados = lista.dados;
  const podeEmitir = pode('fiscal.emitir');

  return (
    <section className={f.pagina}>
      <CabecalhoPagina
        titulo="Notas fiscais"
        subtitulo="NFC-e do balcão (modelo 65)"
        acoes={
          <>
            <Botao variante="secundario" icone="lista" onClick={() => exportar('csv')}>
              Planilha do mês
            </Botao>
            <Botao variante="secundario" icone="caixa" onClick={() => exportar('zip')}>
              CSV + XMLs (zip)
            </Botao>
            {pode('fiscal.configurar') && (
              <BotaoLink para="/notas/configuracao" variante="secundario" icone="chave">
                Configuração fiscal
              </BotaoLink>
            )}
          </>
        }
      />

      {dados?.modoTeste && <FaixaModoTeste mostrarLink={pode('fiscal.configurar')} />}

      <div className={f.barra}>
        <Campo rotulo="De" type="date" value={de} max={ate} onChange={(e) => e.target.value && setDe(e.target.value)} />
        <Campo rotulo="Até" type="date" value={ate} min={de} max={hoje} onChange={(e) => e.target.value && setAte(e.target.value)} />
        <Selecao
          rotulo="Situação"
          vazio="Todas"
          opcoes={STATUS_NOTA.map((s) => ({ valor: s, rotulo: ROTULO_STATUS_NOTA[s] }))}
          value={status}
          onChange={(e) => setStatus(e.target.value as StatusNota | '')}
        />
      </div>
      <p className={f.dica}>A exportação usa o mês da data "Até" ({mesDe(ate).split('-').reverse().join('/')}).</p>

      {dados && dados.autorizadasDeVendaCancelada > 0 && (
        <Aviso tipo="erro">
          {dados.autorizadasDeVendaCancelada} nota(s) autorizada(s) de venda que foi cancelada depois. Cancele a nota também.
        </Aviso>
      )}

      {lista.erro && <Aviso tipo="erro">{lista.erro}</Aviso>}
      {lista.carregando && !dados && <Carregando />}
      {dados && (
        <div className="painel">
          <div className="painel__cabecalho">
            <h2 className="painel__titulo">Notas emitidas</h2>
            <div className={f.contagens}>
              {STATUS_NOTA.filter((s) => dados.porStatus[s] > 0).map((s) => (
                <span key={s} className={classeSelo(s)}>
                  {ROTULO_STATUS_NOTA[s]}: {dados.porStatus[s]}
                </span>
              ))}
            </div>
          </div>
          <Tabela
            linhas={dados.notas}
            chave={(n) => n.id}
            vazio="Nenhuma nota no período."
            colunas={[
              {
                titulo: 'Nota',
                celula: (n) => (
                  <>
                    <strong className="numero">
                      nº {n.numero} · série {n.serie}
                    </strong>
                    {n.semValorFiscal && <span className={f.mensagem}>{n.ambiente === 'TESTE' ? 'teste' : 'homologação'} · sem valor fiscal</span>}
                  </>
                ),
              },
              { titulo: 'Emitida', celula: (n) => formatarDataHora(n.autorizadaEm ?? n.criadaEm), esconderNoCelular: true },
              {
                titulo: 'Venda',
                celula: (n) => (
                  <>
                    nº {n.vendaNumero}
                    {n.vendaCancelada && <span className="selo selo--perigo">venda cancelada</span>}
                  </>
                ),
              },
              { titulo: 'CPF/CNPJ', celula: (n) => n.consumidor ?? '—', esconderNoCelular: true },
              { titulo: 'Total', celula: (n) => <span className="numero">{formatarDinheiro(n.totalCentavos)}</span>, alinhar: 'direita' },
              {
                titulo: 'Situação',
                celula: (n) => (
                  <>
                    <span className={classeSelo(n.status)}>{n.statusRotulo}</span>
                    {n.chave && <span className={f.chave} title="Chave de acesso">{formatarChaveAcesso(n.chave)}</span>}
                    {n.status !== 'AUTORIZADA' && n.mensagem && <span className={f.mensagem}>{n.mensagem}</span>}
                    {n.status === 'CANCELADA' && n.justificativaCancelamento && (
                      <span className={f.mensagem}>
                        Cancelada por {n.canceladaPorNome}: {n.justificativaCancelamento}
                      </span>
                    )}
                  </>
                ),
              },
              {
                titulo: '',
                alinhar: 'direita',
                celula: (n) => (
                  <div className={f.acoes}>
                    {temDanfe(n) && (
                      <Botao variante="discreto" carregando={ocupado === n.id} onClick={() => imprimir(n.id)}>
                        Imprimir
                      </Botao>
                    )}
                    {podeEmitir && podeReemitir(n) && (
                      <Botao variante="secundario" carregando={ocupado === n.vendaId} onClick={() => emitir(n.vendaId, n.id)}>
                        Emitir de novo
                      </Botao>
                    )}
                    {pode('fiscal.cancelar') && podeCancelar(n) && (
                      <Botao variante="perigo" onClick={() => setCancelando(n)}>
                        Cancelar
                      </Botao>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}

      {semNota.dados && semNota.dados.vendas.length > 0 && (
        <div className="painel">
          <div className="painel__cabecalho">
            <h2 className="painel__titulo">Vendas sem nota no período</h2>
          </div>
          <Tabela
            linhas={semNota.dados.vendas}
            chave={(v) => v.vendaId}
            colunas={[
              { titulo: 'Venda', celula: (v) => `nº ${v.vendaNumero}` },
              { titulo: 'Quando', celula: (v) => formatarDataHora(v.vendaEm) },
              { titulo: 'Total', celula: (v) => <span className="numero">{formatarDinheiro(v.totalCentavos)}</span>, alinhar: 'direita' },
              {
                titulo: 'Nota',
                celula: (v) =>
                  v.notaStatus ? (
                    <>
                      <span className={classeSelo(v.notaStatus)}>{ROTULO_STATUS_NOTA[v.notaStatus]}</span>
                      {v.notaMensagem && <span className={f.mensagem}>{v.notaMensagem}</span>}
                    </>
                  ) : (
                    '—'
                  ),
              },
              {
                titulo: '',
                alinhar: 'direita',
                celula: (v) =>
                  podeEmitir ? (
                    <Botao variante="secundario" carregando={ocupado === v.vendaId} onClick={() => emitir(v.vendaId, v.notaId)}>
                      Emitir nota
                    </Botao>
                  ) : null,
              },
            ]}
          />
        </div>
      )}

      {cancelando && (
        <JanelaCancelarNota
          nota={cancelando}
          aoFechar={() => setCancelando(null)}
          aoCancelar={() => {
            setCancelando(null);
            recarregar();
          }}
        />
      )}

      <div className={f.impressao}>{danfe && <FolhaDanfe d={danfe} />}</div>
    </section>
  );
}

function JanelaCancelarNota({ nota, aoFechar, aoCancelar }: { nota: ResumoNota; aoFechar: () => void; aoCancelar: () => void }) {
  const avisos = useAvisos();
  const [justificativa, setJustificativa] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const tamanho = justificativa.trim().length;

  async function confirmar() {
    if (tamanho < 15) return setErro('Escreva pelo menos 15 caracteres (exigência da SEFAZ)');
    setSalvando(true);
    try {
      await api('POST', `/api/fiscal/notas/${nota.id}/cancelar`, { justificativa });
      avisos.sucesso(`Nota nº ${nota.numero} cancelada`);
      aoCancelar();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal
      aberto
      titulo={`Cancelar a nota nº ${nota.numero}`}
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="discreto" onClick={aoFechar}>
            Voltar
          </Botao>
          <Botao variante="perigo" carregando={salvando} onClick={confirmar}>
            Cancelar nota
          </Botao>
        </>
      }
    >
      {nota.cancelamentoForaDoPrazo && (
        <Aviso tipo="erro">Passou o prazo de 30 minutos da SEFAZ-SP. Fale com o contador antes: o cancelamento pode ser recusado.</Aviso>
      )}
      <p>A venda não é cancelada aqui (isso é feito em Vendas do dia). Só a nota.</p>
      <AreaTexto
        rotulo="Justificativa"
        required
        maxLength={255}
        value={justificativa}
        erro={erro}
        dica={`${tamanho}/255 caracteres (mínimo 15)`}
        placeholder="Ex.: cliente desistiu da compra no caixa"
        onChange={(e) => {
          setJustificativa(e.target.value);
          setErro(null);
        }}
      />
    </Modal>
  );
}
