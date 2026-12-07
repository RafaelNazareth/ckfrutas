import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { api, enviarArquivo } from '../../api/cliente.ts';
import type { Produto } from '../../api/tipos.ts';
import { Botao, FotoProduto, Icone, useAvisos } from '../../componentes/index.ts';
import { mensagemErroFoto } from './foto.ts';
import { ErroFoto, prepararFoto } from './prepararFoto.ts';
import e from './Produtos.module.css';

export type FaseFoto = 'ocioso' | 'preparando' | 'enviando' | 'removendo';

/**
 * Estado da foto do produto no formulário.
 * - Produto existente: a foto escolhida é preparada e enviada na hora (POST /api/produtos/:id/foto).
 * - Produto novo: fica guardada como prévia e `enviarDepoisDeCriar(id)` manda logo depois do POST /api/produtos.
 */
export function useFotoProduto({ produto, aoAtualizar }: { produto?: Produto; aoAtualizar?: (p: Produto) => void }) {
  const avisos = useAvisos();
  /** URL local (blob:) da foto escolhida: aparece na hora, antes de o servidor responder. */
  const [previa, setPrevia] = useState<string | null>(null);
  /** Foto preparada que ainda não chegou ao servidor (produto novo, ou envio que falhou). */
  const [pendente, setPendente] = useState<Blob | null>(null);
  const [fase, setFase] = useState<FaseFoto>('ocioso');
  const [erro, setErro] = useState<string | null>(null);
  const [pequena, setPequena] = useState(false);

  // Libera a memória da prévia anterior quando ela muda ou a tela fecha.
  useEffect(() => () => void (previa && URL.revokeObjectURL(previa)), [previa]);

  async function produtoAtualizado(id: string, fotoUrl: string | null): Promise<Produto | null> {
    try {
      return await api<Produto>('GET', `/api/produtos/${encodeURIComponent(id)}`);
    } catch {
      return produto ? { ...produto, fotoUrl } : null;
    }
  }

  async function enviar(id: string, blob: Blob, avisar: boolean): Promise<boolean> {
    setFase('enviando');
    setErro(null);
    try {
      const r = await enviarArquivo<{ fotoUrl: string | null }>('POST', `/api/produtos/${encodeURIComponent(id)}/foto`, blob);
      setPendente(null);
      if (produto && aoAtualizar) {
        const novo = await produtoAtualizado(id, r?.fotoUrl ?? null);
        if (novo) aoAtualizar(novo);
      }
      if (avisar) avisos.sucesso('Foto salva. Já aparece no caixa e no site.');
      return true;
    } catch (x) {
      setErro(mensagemErroFoto(x));
      return false;
    } finally {
      setFase('ocioso');
    }
  }

  async function escolher(arquivo: File) {
    setFase('preparando');
    setErro(null);
    let blob: Blob;
    try {
      const f = await prepararFoto(arquivo);
      setPrevia(f.previa);
      setPendente(f.blob);
      setPequena(f.pequena);
      blob = f.blob;
    } catch (x) {
      setErro(x instanceof ErroFoto ? x.message : 'Não deu para abrir essa foto. Tente outra.');
      setFase('ocioso');
      return;
    }
    if (produto) await enviar(produto.id, blob, true);
    else setFase('ocioso');
  }

  /** Reenvia a foto que falhou (produto já existente). */
  async function tentarDeNovo() {
    if (produto && pendente) await enviar(produto.id, pendente, true);
  }

  /** Esquece a foto escolhida e ainda não enviada (volta para a do servidor). */
  function descartar() {
    setPrevia(null);
    setPendente(null);
    setPequena(false);
    setErro(null);
  }

  async function remover() {
    if (!produto || !produto.fotoUrl) return descartar();
    setFase('removendo');
    setErro(null);
    try {
      await api('DELETE', `/api/produtos/${encodeURIComponent(produto.id)}/foto`);
      descartar();
      const novo = await produtoAtualizado(produto.id, null);
      if (novo && aoAtualizar) aoAtualizar({ ...novo, fotoUrl: novo.fotoUrl ?? null });
      avisos.sucesso('Foto removida. O produto aparece com as iniciais no caixa e no site.');
    } catch (x) {
      setErro(mensagemErroFoto(x));
    } finally {
      setFase('ocioso');
    }
  }

  /** Produto novo: manda a foto escolhida antes de salvar. true = tudo certo (ou não havia foto). */
  async function enviarDepoisDeCriar(id: string): Promise<boolean> {
    if (!pendente) return true;
    return enviar(id, pendente, false);
  }

  const atual = previa ?? produto?.fotoUrl ?? null;
  return {
    /** O que mostrar: a prévia local ou a foto do servidor. */
    atual,
    fase,
    erro,
    pequena: pequena && !!previa,
    /** Escolhida e não enviada (produto novo, ou envio que falhou). */
    pendente: pendente !== null,
    temFotoNoServidor: !!produto?.fotoUrl,
    escolher,
    tentarDeNovo,
    descartar,
    remover,
    enviarDepoisDeCriar,
  };
}

export type EstadoFoto = ReturnType<typeof useFotoProduto>;

const TEXTO_FASE: Record<Exclude<FaseFoto, 'ocioso'>, string> = {
  preparando: 'Preparando a foto…',
  enviando: 'Enviando a foto…',
  removendo: 'Removendo a foto…',
};

/** Campo "Foto do produto": quadro grande com a foto (ou convite para adicionar) e as ações ao lado. */
export function CampoFoto({ nome, foto, novo }: { nome: string; foto: EstadoFoto; novo: boolean }) {
  const galeria = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [arrastando, setArrastando] = useState(false);
  const [confirmandoRemocao, setConfirmandoRemocao] = useState(false);
  const ocupado = foto.fase !== 'ocioso';
  const temFoto = !!foto.atual;
  const idDica = 'foto-produto-dica';

  function aoEscolherArquivo(ev: ChangeEvent<HTMLInputElement>) {
    const arquivo = ev.target.files?.[0];
    ev.target.value = ''; // deixa escolher o mesmo arquivo de novo
    if (arquivo) {
      setConfirmandoRemocao(false);
      void foto.escolher(arquivo);
    }
  }

  function aoSoltar(ev: DragEvent<HTMLDivElement>) {
    ev.preventDefault();
    setArrastando(false);
    const arquivo = ev.dataTransfer.files?.[0];
    if (arquivo && !ocupado) void foto.escolher(arquivo);
  }

  function pedirRemocao() {
    // Foto só local (não enviada): sai sem perguntar.
    if (foto.pendente || !foto.temFotoNoServidor) return foto.descartar();
    setConfirmandoRemocao(true);
  }

  const nomeLegivel = nome.trim() || 'produto';

  return (
    <div className={e.campoFoto}>
      <div
        className={e.fotoQuadro}
        data-arrastando={arrastando || undefined}
        data-vazio={!temFoto || undefined}
        aria-busy={ocupado || undefined}
        onDragOver={(ev) => {
          if (ocupado) return;
          ev.preventDefault();
          setArrastando(true);
        }}
        onDragLeave={() => setArrastando(false)}
        onDrop={aoSoltar}
      >
        {temFoto ? (
          <FotoProduto nome={nomeLegivel} fotoUrl={foto.atual} tamanho="g" prioridade alt={`Foto de ${nomeLegivel}`} className={e.fotoImagem} />
        ) : (
          <button
            type="button"
            className={e.fotoVazia}
            onClick={() => galeria.current?.click()}
            disabled={ocupado}
            aria-describedby={idDica}
          >
            <span className={e.fotoVaziaIcone}>
              <Icone nome="camera" tamanho={30} />
            </span>
            <strong>Adicionar foto</strong>
            <span>Tire uma foto com o celular ou escolha da galeria</span>
          </button>
        )}
        {ocupado && (
          <div className={e.fotoOcupado} role="status">
            <span className="girador" aria-hidden="true" />
            {TEXTO_FASE[foto.fase as Exclude<FaseFoto, 'ocioso'>]}
          </div>
        )}
        {!ocupado && foto.pendente && novo && <span className={e.fotoSelo}>Será enviada ao cadastrar</span>}
        {!ocupado && foto.pendente && !novo && foto.erro && <span className={`${e.fotoSelo} ${e.fotoSeloErro}`}>Não enviada</span>}
      </div>

      <div className={e.fotoLado}>
        <div className={e.fotoBotoes}>
          <Botao variante="secundario" icone="imagem" onClick={() => galeria.current?.click()} disabled={ocupado}>
            {temFoto ? 'Trocar foto' : 'Escolher da galeria'}
          </Botao>
          <Botao variante="secundario" icone="camera" className={e.soToque} onClick={() => camera.current?.click()} disabled={ocupado}>
            Tirar foto
          </Botao>
          {temFoto && !confirmandoRemocao && (
            <Botao variante="discreto" icone="lixeira" className={e.fotoRemover} onClick={pedirRemocao} disabled={ocupado}>
              Remover foto
            </Botao>
          )}
        </div>

        {confirmandoRemocao && (
          <div className={e.fotoConfirmar} role="group" aria-label="Confirmar remoção da foto">
            <p>Remover a foto? O produto passa a aparecer com as iniciais no caixa e no site.</p>
            <div className={e.fotoBotoes}>
              <Botao
                variante="perigo"
                onClick={async () => {
                  setConfirmandoRemocao(false);
                  await foto.remover();
                }}
              >
                Remover
              </Botao>
              <Botao variante="discreto" onClick={() => setConfirmandoRemocao(false)}>
                Manter foto
              </Botao>
            </div>
          </div>
        )}

        {foto.erro && (
          <div className={e.fotoErro} role="alert">
            <Icone nome="alerta" tamanho={18} />
            <div>
              <p>{foto.erro}</p>
              {foto.pendente && !novo && (
                <div className={e.fotoBotoes}>
                  <Botao variante="secundario" onClick={() => void foto.tentarDeNovo()} disabled={ocupado}>
                    Tentar enviar de novo
                  </Botao>
                  <Botao variante="discreto" onClick={foto.descartar} disabled={ocupado}>
                    Descartar
                  </Botao>
                </div>
              )}
            </div>
          </div>
        )}

        {foto.pequena && !foto.erro && (
          <p className={e.fotoAviso}>Foto pequena: pode ficar sem nitidez no site. Se der, tire outra mais de perto.</p>
        )}

        <ul className={e.fotoDicas} id={idDica}>
          <li>Fruta de frente, com boa luz e fundo claro.</li>
          <li>A foto é cortada em quadrado pelo centro.</li>
          <li>{novo ? 'A foto vai junto quando você cadastrar o produto.' : 'A troca vale na hora no caixa e no site.'}</li>
        </ul>

        <input ref={galeria} type="file" accept="image/*" hidden onChange={aoEscolherArquivo} />
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={aoEscolherArquivo} />
      </div>
    </div>
  );
}
