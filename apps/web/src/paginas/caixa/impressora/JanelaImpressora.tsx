/**
 * Janela "Impressora" do caixa (Elgin i9, doc 26): como imprimir, página de teste, gaveta e configuração deste
 * computador. Como na balança: só o ADMIN muda a configuração; o operador testa e escolhe a porta de novo.
 */
import { useState } from 'react';
import { Botao, Modal } from '../../../componentes/index.ts';
import { descreverPorta, temWebSerial } from '../balanca/webSerial.ts';
import { COLUNAS, VELOCIDADES_IMPRESSORA, type ConfigImpressora, type ModoImpressora } from './config.ts';
import { escolherPortaImpressora } from './porta.ts';
import { imprimirTeste, salvarConfigImpressora, testarGaveta, useConfigImpressora } from './servico.ts';
import css from '../balanca/Balanca.module.css';

const MODOS: { id: ModoImpressora; nome: string; detalhe: string }[] = [
  { id: 'NAVEGADOR', nome: 'Pelo Windows', detalhe: 'i9 instalada com o driver da Elgin. Funciona em qualquer cabo.' },
  { id: 'DIRETA', nome: 'Direto na porta', detalhe: 'Cabo serial ou USB como porta COM. Corta o papel e abre a gaveta.' },
];

export interface PropsJanelaImpressora {
  podeConfigurar: boolean;
  aoFechar: () => void;
  /** Modo Windows: o caixa imprime um comprovante de exemplo pela janela de impressão do navegador. */
  aoTestarPeloWindows: () => void;
}

export function JanelaImpressora({ podeConfigurar, aoFechar, aoTestarPeloWindows }: PropsJanelaImpressora) {
  const config = useConfigImpressora();
  const [r, setR] = useState<ConfigImpressora>(config);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const serial = temWebSerial();
  const mudou = JSON.stringify(r) !== JSON.stringify(config);
  const direta = r.modo === 'DIRETA' && serial;
  const mudar = <K extends keyof ConfigImpressora>(k: K, v: ConfigImpressora[K]) => setR((x) => ({ ...x, [k]: v }));

  async function rodar(acao: () => Promise<void>, ok: string) {
    setErro(null);
    setAviso(null);
    setOcupado(true);
    try {
      await acao();
      setAviso(ok);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível falar com a impressora');
    } finally {
      setOcupado(false);
    }
  }

  async function trocarPorta() {
    setErro(null);
    try {
      const info = await escolherPortaImpressora();
      if (!info) return;
      const nova = { ...(podeConfigurar ? r : config), modo: 'DIRETA' as const, porta: { ...info } };
      setR(nova);
      salvarConfigImpressora(nova);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível escolher a porta');
    }
  }

  function testar() {
    if (!direta) {
      aoTestarPeloWindows();
      return;
    }
    void rodar(() => imprimirTeste(r), 'Página de teste enviada. A régua de números deve caber numa linha só e os acentos devem sair certos.');
  }

  return (
    <Modal
      aberto
      titulo="Impressora"
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="secundario" onClick={testar} carregando={ocupado}>
            Imprimir teste
          </Botao>
          {podeConfigurar ? (
            <Botao
              onClick={() => {
                salvarConfigImpressora(r);
                setAviso('Configuração salva neste computador.');
              }}
              disabled={!mudou}
            >
              Salvar
            </Botao>
          ) : (
            <Botao onClick={aoFechar}>Fechar</Botao>
          )}
        </>
      }
    >
      <div className={css.janela}>
        <section className={css.coluna} aria-label="Como imprimir">
          <div className={css.explica}>
            <p>
              A impressora da loja é a <strong>Elgin i9</strong> (térmica, bobina de 80 mm, com guilhotina). Ela imprime o comprovante da venda e o
              fechamento do caixa. Ela <strong>não é fiscal</strong>: a NFC-e ainda não existe no sistema.
            </p>
            {direta ? (
              <>
                <p>
                  <strong>Direto na porta:</strong> o caixa manda os comandos da impressora (ESC/POS) pelo cabo. Use com a i9 no cabo serial, ou no USB
                  com o driver "porta COM virtual" da Elgin. A velocidade tem de ser a mesma da impressora: desligue a i9, segure o botão
                  <strong> Avanço</strong> e ligue. A folha de autoteste mostra a velocidade.
                </p>
                <p>Na impressão direta a <strong>gaveta</strong> ligada na i9 abre sozinha (escolha quando, ao lado).</p>
              </>
            ) : (
              <>
                <p>
                  <strong>Pelo Windows:</strong> instale o driver da Elgin i9 (site da Elgin), deixe a i9 como <strong>impressora padrão</strong> e, nas
                  preferências dela, papel 80 mm e "cortar no fim do documento".
                </p>
                <p>
                  Para imprimir <strong>sem a janela de impressão</strong>, abra o caixa por um atalho do Chrome com <code>--kiosk-printing</code>
                  (o roteiro está no doc 26). Pelo Windows a gaveta só abre se o driver da Elgin estiver configurado para isso.
                </p>
              </>
            )}
          </div>
          {direta && (
            <div className={css.botoes}>
              <Botao variante="secundario" onClick={() => void rodar(() => testarGaveta(r), 'Pulso enviado para a gaveta.')} carregando={ocupado}>
                Abrir gaveta
              </Botao>
            </div>
          )}
          {aviso && <p className={css.ok} role="status">{aviso}</p>}
          {erro && <p className={css.erro} role="alert">{erro}</p>}
        </section>

        <section className={css.coluna} aria-label="Configuração da impressora">
          <fieldset className={css.config} disabled={!podeConfigurar}>
            <legend className={css.rotulo}>Configuração deste computador</legend>
            {!podeConfigurar && <p className={css.dica}>Só o administrador muda a configuração. Você pode imprimir o teste e escolher a porta.</p>}
            <div className={css.modos} role="radiogroup" aria-label="Como imprimir">
              {MODOS.filter((m) => m.id !== 'DIRETA' || serial).map((m) => (
                <label key={m.id} className={`${css.modo} ${r.modo === m.id ? css.modoAtivo : ''}`}>
                  <input type="radio" name="modo-impressora" checked={r.modo === m.id} onChange={() => mudar('modo', m.id)} />
                  <span>
                    <strong>{m.nome}</strong>
                    <span className={css.suave}>{m.detalhe}</span>
                  </span>
                </label>
              ))}
            </div>
            {!serial && <p className={css.aviso}>Este navegador não acessa portas seriais: só a impressão pelo Windows aparece. Use Chrome ou Edge.</p>}
          </fieldset>

          {direta && (
            <div className={css.porta}>
              <span>
                <span className={css.rotulo}>Porta</span>
                <span>{r.porta ? descreverPorta(r.porta) : 'Nenhuma escolhida'}</span>
              </span>
              <Botao variante="secundario" onClick={() => void trocarPorta()}>
                {r.porta ? 'Trocar porta' : 'Escolher porta'}
              </Botao>
            </div>
          )}

          <fieldset className={css.config} disabled={!podeConfigurar}>
            <div className={css.grade}>
              {direta && (
                <>
                  <Escolha rotulo="Velocidade" valor={String(r.baudRate)} opcoes={VELOCIDADES_IMPRESSORA.map((v) => [String(v), `${v} bps`])} aoMudar={(v) => mudar('baudRate', Number(v) as ConfigImpressora['baudRate'])} />
                  <Escolha rotulo="Colunas" valor={String(r.colunas)} opcoes={COLUNAS.map((c) => [String(c), c === 48 ? '48 (bobina 80 mm)' : c === 42 ? '42' : '32 (bobina 58 mm)'])} aoMudar={(v) => mudar('colunas', Number(v) as ConfigImpressora['colunas'])} />
                  <Escolha rotulo="Acentos" valor={r.acentos} opcoes={[['PC850', 'Página PC850'], ['SEM_ACENTO', 'Sem acentos']]} aoMudar={(v) => mudar('acentos', v as ConfigImpressora['acentos'])} />
                  <Escolha rotulo="Abrir a gaveta" valor={r.gaveta} opcoes={[['NUNCA', 'Nunca'], ['DINHEIRO', 'Venda com dinheiro'], ['SEMPRE', 'Toda venda']]} aoMudar={(v) => mudar('gaveta', v as ConfigImpressora['gaveta'])} />
                </>
              )}
              <Escolha rotulo="Imprimir sozinho" valor={r.automatica} opcoes={[['NAO', 'Não (F8 imprime)'], ['SEMPRE', 'Toda venda'], ['FIADO', 'Só venda no fiado']]} aoMudar={(v) => mudar('automatica', v as ConfigImpressora['automatica'])} />
              <Escolha rotulo="Vias no fiado" valor={String(r.viasFiado)} opcoes={[['1', '1 via'], ['2', '2 vias (cliente e loja)']]} aoMudar={(v) => mudar('viasFiado', Number(v) as 1 | 2)} />
              {direta && (
                <label className={css.marcar}>
                  <input type="checkbox" checked={r.cortar} onChange={(e) => mudar('cortar', e.target.checked)} />
                  Cortar o papel (guilhotina)
                </label>
              )}
            </div>
          </fieldset>
        </section>
      </div>
    </Modal>
  );
}

function Escolha({ rotulo, valor, opcoes, aoMudar }: { rotulo: string; valor: string; opcoes: readonly (readonly [string, string])[]; aoMudar: (v: string) => void }) {
  return (
    <label className={css.escolha}>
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
