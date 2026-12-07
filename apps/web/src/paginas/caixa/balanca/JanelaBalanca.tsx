/**
 * Janela "Balança" do caixa: situação, peso ao vivo, TESTAR LEITURA (bytes em hexadecimal + peso decodificado)
 * e configuração deste computador.
 *
 * Quem mexe no quê (provisório, doc 18 §18.4):
 *  - ADMIN muda a configuração (modo, protocolo, velocidade…): errar aqui faz o caixa ler peso errado.
 *  - OPERADOR vê a situação, testa a leitura, reconecta e escolhe a porta de novo (ex.: trocou o cabo de USB),
 *    porque isso acontece no meio do expediente, sem administrador por perto.
 */
import { useState } from 'react';
import { Botao, Modal } from '../../../componentes/index.ts';
import { formatarQuantidade } from '../../../formatos.ts';
import { indicadorBalanca, pesoAoVivo, textoSituacao } from './apresentacao.ts';
import { VELOCIDADES, comPadraoToledo8217, type ConfigBalanca, type ModoBalanca } from './config.ts';
import type { RegistroBytes } from './motor.ts';
import { PROTOCOLOS, type Leitura, type ProtocoloBalanca } from './protocolos.ts';
import { aplicarConfig, procurarVelocidadeDaBalanca, reconectarBalanca, simulador } from './servico.ts';
import { useBalanca } from './useBalanca.ts';
import { descreverPorta, escolherPorta, temWebSerial } from './webSerial.ts';
import css from './Balanca.module.css';

const MODOS: { id: ModoBalanca; nome: string; detalhe: string }[] = [
  { id: 'NENHUMA', nome: 'Sem balança', detalhe: 'O operador digita o peso.' },
  { id: 'SERIAL', nome: 'Balança no cabo', detalhe: 'Serial (DB-9) ou USB. Lê o peso sozinho.' },
  { id: 'SIMULADA', nome: 'Simulada', detalhe: 'Para demonstração e treino, sem aparelho.' },
];

export function JanelaBalanca({ aoFechar, podeConfigurar }: { aoFechar: () => void; podeConfigurar: boolean }) {
  const { estado, config, modo } = useBalanca();
  const [rascunho, setRascunho] = useState<ConfigBalanca>(config);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  /** Velocidade sendo testada agora ("2400 bps"), ou null fora da procura. */
  const [procurando, setProcurando] = useState<string | null>(null);
  const [congelado, setCongelado] = useState<RegistroBytes[] | null>(null);
  const [, redesenhar] = useState(0);
  const serial = temWebSerial();
  const mudou = JSON.stringify(rascunho) !== JSON.stringify(config);
  const ind = indicadorBalanca(modo, estado);
  const peso = pesoAoVivo(estado.situacao);
  /** Mais recente em cima (não precisa rolar). */
  const registro = (congelado ?? estado.registro).slice(-14).reverse();

  const mudar = <K extends keyof ConfigBalanca>(k: K, v: ConfigBalanca[K]) => setRascunho((r) => ({ ...r, [k]: v }));

  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      await aplicarConfig(rascunho);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível salvar');
    } finally {
      setSalvando(false);
    }
  }

  /** Balança da loja (doc 26): preenche protocolo/bits/paridade da Toledo 8217 e já procura a velocidade. */
  async function usarToledo8217() {
    const nova = comPadraoToledo8217(rascunho);
    setRascunho(nova);
    if (nova.porta) await procurar(nova);
  }

  async function procurar(base: ConfigBalanca = rascunho) {
    if (!base.porta) return setErro('Escolha a porta da balança primeiro.');
    setErro(null);
    setAviso(null);
    setProcurando('…');
    try {
      const r = await procurarVelocidadeDaBalanca(base, (baud) => setProcurando(`${baud} bps`));
      if (r.achou) {
        setRascunho({ ...base, modo: 'SERIAL', baudRate: r.baudRate as ConfigBalanca['baudRate'] });
        setAviso(`Achou: ${r.baudRate} bps (a balança respondeu "${r.amostra}"). Configuração salva.`);
      } else {
        setErro(
          `A balança não respondeu em nenhuma velocidade (${r.tentadas.join(', ')} bps). Confira: balança ligada, cabo no computador, ` +
            'driver USB da Toledo instalado (aparece uma porta COM no Gerenciador de Dispositivos) e protocolo P05A no parâmetro C09.',
        );
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível procurar');
    } finally {
      setProcurando(null);
    }
  }

  async function trocarPorta() {
    setErro(null);
    try {
      const info = await escolherPorta();
      if (!info) return;
      const base = podeConfigurar ? rascunho : config;
      const nova = { ...base, modo: 'SERIAL' as const, porta: { ...info } };
      setRascunho(nova);
      await aplicarConfig(nova);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível abrir a porta');
    }
  }

  return (
    <Modal
      aberto
      titulo="Balança"
      aoFechar={aoFechar}
      rodape={
        <>
          {modo !== 'NENHUMA' && (
            <Botao variante="secundario" onClick={() => void reconectarBalanca()}>
              Reconectar
            </Botao>
          )}
          {podeConfigurar ? (
            <Botao onClick={() => void salvar()} carregando={salvando} disabled={!mudou}>
              Salvar e conectar
            </Botao>
          ) : (
            <Botao onClick={aoFechar}>Fechar</Botao>
          )}
        </>
      }
    >
      <div className={css.janela}>
        {/* ---------- esquerda: situação + testar leitura ---------- */}
        <section className={css.coluna} aria-label="Leitura da balança">
          <div className={`${css.situacao} ${ind ? css[`nivel_${ind.nivel}`] : ''}`}>
            <span className={css.bolinha} aria-hidden="true" />
            <span>
              <strong>{ind?.texto ?? 'Sem balança: o peso é digitado'}</strong>
              {estado.descricao && modo === 'SERIAL' && <span className={css.suave}> · {estado.descricao}</span>}
            </span>
          </div>
          {estado.mensagem && <p className={css.mensagem}>{estado.mensagem}</p>}

          {modo === 'NENHUMA' && (
            <div className={css.explica}>
              <p>Com a balança ligada no computador, o caixa lê o peso sozinho: o operador passa o produto, confere o peso na tela e aperta Enter.</p>
              <p>
                Para ligar (administrador): escolha <strong>Balança no cabo</strong>, a porta (serial DB-9 ou USB), o protocolo do manual e salve. Em
                "Testar leitura" aparecem os bytes que a balança manda, para conferir o protocolo.
              </p>
              <p>Para treinar ou demonstrar sem aparelho, use <strong>Simulada</strong>.</p>
            </div>
          )}

          {modo !== 'NENHUMA' && (
            <div className={css.peso} aria-live="polite">
              <span className={`${css.pesoValor} numero`}>{peso !== null ? formatarQuantidade(peso, 'KG') : estado.situacao?.tipo === 'SEM_PESO' ? formatarQuantidade(0, 'KG') : '—'}</span>
              <span className={estado.situacao?.tipo === 'ESTAVEL' ? css.estavel : css.suave}>
                {estado.conexao === 'CONECTADA' ? textoSituacao(estado.situacao) : 'Sem leitura'}
              </span>
            </div>
          )}

          {modo === 'SIMULADA' && (
            <div className={css.simulador}>
              <span className={css.rotulo}>Simulador</span>
              <div className={css.botoes}>
                <Botao variante="secundario" onClick={() => { simulador.colocar(); redesenhar((n) => n + 1); }}>
                  Pôr produto
                </Botao>
                <Botao variante="secundario" onClick={() => { simulador.retirar(); redesenhar((n) => n + 1); }}>
                  Tirar do prato
                </Botao>
                {simulador.caboSolto ? (
                  <Botao variante="secundario" onClick={() => { simulador.religarCabo(); redesenhar((n) => n + 1); }}>
                    Religar cabo
                  </Botao>
                ) : (
                  <Botao variante="discreto" onClick={() => { simulador.soltarCabo(); redesenhar((n) => n + 1); }}>
                    Soltar cabo
                  </Botao>
                )}
              </div>
            </div>
          )}

          {modo !== 'NENHUMA' && (
            <div className={css.teste}>
              <div className={css.testeCabecalho}>
                <h3>Testar leitura</h3>
                <button type="button" className={css.link} onClick={() => setCongelado(congelado ? null : estado.registro)}>
                  {congelado ? 'Continuar' : 'Pausar'}
                </button>
              </div>
              {estado.ultimoQuadro && (
                <p className={css.quadro}>
                  <code>{estado.ultimoQuadro.texto}</code>
                  <span aria-hidden="true">→</span>
                  <strong>{textoLeitura(estado.ultimoQuadro.leitura)}</strong>
                </p>
              )}
              <ol className={css.registro} aria-label="Bytes enviados e recebidos">
                {registro.length === 0 && <li className={css.suave}>Nada ainda.</li>}
                {registro.map((r, n) => (
                  <li key={`${r.em}-${n}`} className={r.direcao === 'RX' ? css.rx : css.tx}>
                    <span className={css.direcao}>{r.direcao === 'RX' ? 'recebido' : 'enviado'}</span>
                    <code className={css.hex}>{r.hex}</code>
                    <code className={css.texto}>{r.texto}</code>
                  </li>
                ))}
              </ol>
              <p className={css.dica}>
                Hexadecimal à esquerda, texto à direita. Sem nada recebido: confira velocidade, bits e paridade com o manual da balança.
              </p>
            </div>
          )}
        </section>

        {/* ---------- direita: configuração ---------- */}
        <section className={css.coluna} aria-label="Configuração da balança">
          <fieldset className={css.config} disabled={!podeConfigurar}>
            <legend className={css.rotulo}>Configuração deste computador</legend>
            {!podeConfigurar && (
              <p className={css.dica}>
                Só o administrador muda a configuração.{modo !== 'NENHUMA' && ' Você pode testar, reconectar e escolher a porta.'}
              </p>
            )}
            <div className={css.modos} role="radiogroup" aria-label="Tipo de balança">
              {MODOS.filter((m) => m.id !== 'SERIAL' || serial).map((m) => (
                <label key={m.id} className={`${css.modo} ${rascunho.modo === m.id ? css.modoAtivo : ''}`}>
                  <input type="radio" name="modo-balanca" checked={rascunho.modo === m.id} onChange={() => mudar('modo', m.id)} />
                  <span>
                    <strong>{m.nome}</strong>
                    <span className={css.suave}>{m.detalhe}</span>
                  </span>
                </label>
              ))}
            </div>
            {!serial && (
              <p className={css.aviso}>
                Este navegador não acessa portas seriais, por isso a opção "Balança no cabo" não aparece. Use o Google Chrome ou o
                Microsoft Edge no computador do caixa (celular e Safari não têm esse recurso).
              </p>
            )}
          </fieldset>

          {/* Porta fora do fieldset: o operador também escolhe de novo (ex.: cabo trocado de entrada USB). */}
          {rascunho.modo === 'SERIAL' && serial && (
            <div className={css.porta}>
              <span>
                <span className={css.rotulo}>Porta</span>
                <span>{rascunho.porta ? descreverPorta(rascunho.porta) : 'Nenhuma escolhida'}</span>
              </span>
              <Botao variante="secundario" onClick={() => void trocarPorta()}>
                {rascunho.porta ? 'Trocar porta' : 'Escolher porta'}
              </Botao>
            </div>
          )}

          <fieldset className={css.config} disabled={!podeConfigurar}>
            {rascunho.modo === 'SERIAL' && serial && (
              <>
                <div className={css.atalhos8217}>
                  <Botao variante="secundario" onClick={() => void usarToledo8217()} disabled={procurando !== null}>
                    Usar padrão Toledo 8217
                  </Botao>
                  <Botao variante="secundario" onClick={() => void procurar()} carregando={procurando !== null} disabled={!rascunho.porta}>
                    {procurando ? `Testando ${procurando}` : 'Procurar velocidade'}
                  </Botao>
                </div>
                <p className={css.dica}>
                  A balança da loja é a Toledo 8217 (protocolo P05A, 8 bits, sem paridade). A velocidade é a do parâmetro C10 dela: "Procurar
                  velocidade" testa 2400, 9600, 4800, 19200 e 1200 sozinho.
                </p>
                <div className={css.grade}>
                  <Escolha rotulo="Protocolo" valor={rascunho.protocolo} opcoes={PROTOCOLOS.map((p) => [p.id, p.nome])} aoMudar={(v) => {
                    const protocolo = v as ProtocoloBalanca;
                    setRascunho((r) => ({ ...r, protocolo, enviarPedido: protocolo !== 'TOLEDO_P03' }));
                  }} larga />
                  <Escolha rotulo="Velocidade" valor={String(rascunho.baudRate)} opcoes={VELOCIDADES.map((v) => [String(v), `${v} bps`])} aoMudar={(v) => mudar('baudRate', Number(v) as ConfigBalanca['baudRate'])} />
                  <Escolha rotulo="Bits de dados" valor={String(rascunho.dataBits)} opcoes={[['8', '8'], ['7', '7']]} aoMudar={(v) => mudar('dataBits', Number(v) as 7 | 8)} />
                  <Escolha rotulo="Paridade" valor={rascunho.parity} opcoes={[['none', 'Nenhuma'], ['even', 'Par'], ['odd', 'Ímpar']]} aoMudar={(v) => mudar('parity', v as ConfigBalanca['parity'])} />
                  <Escolha rotulo="Bits de parada" valor={String(rascunho.stopBits)} opcoes={[['1', '1'], ['2', '2']]} aoMudar={(v) => mudar('stopBits', Number(v) as 1 | 2)} />
                  <Escolha rotulo="Casas decimais" valor={String(rascunho.casasDecimais)} opcoes={[['3', '3 (01235 = 1,235 kg)'], ['2', '2 (00123 = 1,23 kg)']]} aoMudar={(v) => mudar('casasDecimais', Number(v) as 2 | 3)} />
                </div>
                <p className={css.dica}>{PROTOCOLOS.find((p) => p.id === rascunho.protocolo)?.detalhe}</p>
              </>
            )}

            {rascunho.modo !== 'NENHUMA' && (
              <div className={css.grade}>
                <Escolha rotulo="Pedir peso a cada" valor={String(rascunho.intervaloMs)} opcoes={[100, 200, 300, 500, 1000].map((v) => [String(v), `${v} ms`])} aoMudar={(v) => mudar('intervaloMs', Number(v))} />
                <Escolha rotulo="Estável após" valor={String(rascunho.leiturasEstaveis)} opcoes={[1, 2, 3, 4, 5].map((v) => [String(v), v === 1 ? '1 leitura' : `${v} leituras iguais`])} aoMudar={(v) => mudar('leiturasEstaveis', Number(v))} />
                {rascunho.modo === 'SERIAL' && (
                  <label className={css.marcar}>
                    <input type="checkbox" checked={rascunho.enviarPedido} onChange={(e) => mudar('enviarPedido', e.target.checked)} />
                    Enviar pedido de peso (ENQ, 05)
                  </label>
                )}
              </div>
            )}
          </fieldset>
          {aviso && <p className={css.ok} role="status">{aviso}</p>}
          {erro && <p className={css.erro} role="alert">{erro}</p>}
        </section>
      </div>
    </Modal>
  );
}

function Escolha({
  rotulo,
  valor,
  opcoes,
  aoMudar,
  larga,
}: {
  rotulo: string;
  valor: string;
  opcoes: readonly (readonly [string, string])[];
  aoMudar: (v: string) => void;
  larga?: boolean;
}) {
  return (
    <label className={`${css.escolha} ${larga ? css.larga : ''}`}>
      <span className={css.rotulo}>{rotulo}</span>
      <select value={valor} onChange={(e) => aoMudar(e.target.value)}>
        {opcoes.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
    </label>
  );
}

function textoLeitura(l: Leitura): string {
  switch (l.tipo) {
    case 'PESO':
      return `${formatarQuantidade(l.milesimos, 'KG')}${l.instavel ? ' (mexendo)' : ''}`;
    case 'INSTAVEL':
      return 'instável';
    case 'NEGATIVO':
      return 'negativo';
    case 'SOBRECARGA':
      return 'sobrecarga';
    case 'ERRO':
      return l.motivo;
  }
}
