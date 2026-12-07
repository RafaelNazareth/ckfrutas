import { useEffect, useId, useState, type FormEvent } from 'react';
import { PERFIS, type Perfil } from '@frutas/dominio';
import { api, ErroApi, mensagemDeErro } from '../../api/cliente.ts';
import { Aviso, Botao, CabecalhoPagina, Campo, Carregando, Modal, Tabela, useAvisos, type Coluna } from '../../componentes/index.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { formatarData, iniciais } from '../../formatos.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import {
  erroLogin,
  erroSenha,
  mudancasUsuario,
  NOME_PERFIL,
  normalizarLogin,
  permissoesDoPerfil,
  podeTirarAdmin,
  RESUMO_PERFIL,
  type Usuario,
} from './logica.ts';
import css from './Usuarios.module.css';

const SELO_PERFIL: Record<Perfil, string> = { ADMIN: 'selo--uva', OPERADOR: 'selo--alerta', CONSULTA: '' };

/** Rota /usuarios — só ADMIN. Criar login, mudar perfil, trocar senha, ativar/desativar (nunca apagar). */
export function PaginaUsuarios() {
  const { usuario: eu } = useSessao();
  const { dados, erro, carregando, recarregar } = useConsulta<Usuario[]>('/api/usuarios');
  const [novoAberto, setNovoAberto] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const usuarios = dados ?? [];
  const editando = editandoId ? (usuarios.find((u) => u.id === editandoId) ?? null) : null;
  const ativos = usuarios.filter((u) => u.ativo).length;

  const colunas: Coluna<Usuario>[] = [
    {
      titulo: 'Nome',
      celula: (u) => (
        <span className={u.ativo ? css.pessoa : `${css.pessoa} ${css.linhaInativa}`}>
          <span className={css.avatar} aria-hidden="true">
            {iniciais(u.nome)}
          </span>
          <span className={css.nome}>
            {u.nome}
            {u.id === eu?.id && <span className={css.voce}> (você)</span>}
          </span>
        </span>
      ),
    },
    { titulo: 'Login', celula: (u) => <span className={css.login}>{u.login}</span> },
    { titulo: 'Perfil', celula: (u) => <span className={`selo ${SELO_PERFIL[u.perfil]}`}>{NOME_PERFIL[u.perfil]}</span> },
    {
      titulo: 'Situação',
      celula: (u) => <span className={`selo ${u.ativo ? 'selo--ok' : 'selo--perigo'}`}>{u.ativo ? 'Ativo' : 'Desativado'}</span>,
    },
    { titulo: 'Desde', celula: (u) => formatarData(u.criadoEm), esconderNoCelular: true },
  ];

  return (
    <>
      <CabecalhoPagina
        titulo="Usuários"
        subtitulo="Quem entra no sistema e o que pode fazer. Toque num usuário para editar."
        acoes={
          <Botao icone="mais" onClick={() => setNovoAberto(true)}>
            Novo usuário
          </Botao>
        }
      />

      {carregando && !dados && <Carregando texto="Buscando usuários…" />}
      {erro && (
        <Aviso tipo="erro" acao={<Botao variante="discreto" onClick={recarregar}>Tentar de novo</Botao>}>
          {erro}
        </Aviso>
      )}
      {dados && (
        <section className={`painel ${css.painelLista}`}>
          <div className="painel__cabecalho">
            <h2 className="painel__titulo">Pessoas com acesso</h2>
            <span className="selo">
              {ativos} ativo{ativos === 1 ? '' : 's'} de {usuarios.length}
            </span>
          </div>
          <Tabela
            colunas={colunas}
            linhas={usuarios}
            chave={(u) => u.id}
            aoClicarLinha={(u) => setEditandoId(u.id)}
            vazio="Nenhum usuário. Crie o primeiro."
          />
        </section>
      )}

      <details className={`painel ${css.matriz}`}>
        <summary className={css.matrizResumo}>
          <span className="painel__titulo">O que cada perfil pode fazer</span>
          <span className={css.matrizAbrir}>Ver permissões</span>
        </summary>
        <div className={css.matrizGrade}>
          {PERFIS.map((p) => (
            <div key={p} className={css.matrizPerfil}>
              <h3>
                <span className={`selo ${SELO_PERFIL[p]}`}>{NOME_PERFIL[p]}</span>
              </h3>
              <ul>
                {permissoesDoPerfil(p).map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className={`texto-suave ${css.notaMatriz}`}>
          Parte dessa divisão ainda está para ser confirmada com a loja.
        </p>
      </details>

      <ModalNovoUsuario
        aberto={novoAberto}
        aoFechar={() => setNovoAberto(false)}
        aoSalvar={() => {
          setNovoAberto(false);
          recarregar();
        }}
      />
      <ModalEditarUsuario
        key={editando?.id ?? 'nenhum'}
        usuario={editando}
        euId={eu?.id ?? ''}
        todos={usuarios}
        aoFechar={() => setEditandoId(null)}
        aoSalvar={() => {
          setEditandoId(null);
          recarregar();
        }}
      />
    </>
  );
}

// ---------- escolha de perfil ----------

function EscolhaPerfil({
  valor,
  aoMudar,
  bloqueados = [],
  motivoBloqueio,
  erro,
}: {
  valor: Perfil;
  aoMudar: (p: Perfil) => void;
  bloqueados?: readonly Perfil[];
  motivoBloqueio?: string;
  erro?: string;
}) {
  const id = useId();
  return (
    <fieldset className={css.perfis}>
      <legend>Perfil</legend>
      {PERFIS.map((p) => (
        <div key={p} className={css.perfil}>
          <input
            type="radio"
            id={`${id}-${p}`}
            name={`${id}-perfil`}
            value={p}
            checked={valor === p}
            disabled={bloqueados.includes(p)}
            onChange={() => aoMudar(p)}
          />
          <label htmlFor={`${id}-${p}`}>
            <span className={css.perfilTitulo}>{NOME_PERFIL[p]}</span>
            <span className={css.perfilResumo}>{RESUMO_PERFIL[p]}</span>
            <details className={css.perfilDetalhe} onClick={(e) => e.stopPropagation()}>
              <summary>Ver tudo que pode</summary>
              <ul>
                {permissoesDoPerfil(p).map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            </details>
          </label>
        </div>
      ))}
      {bloqueados.length > 0 && motivoBloqueio && <p className="texto-suave">{motivoBloqueio}</p>}
      {erro && <p className="campo__mensagem-erro" role="alert">{erro}</p>}
    </fieldset>
  );
}

// ---------- novo usuário ----------

function ModalNovoUsuario({ aberto, aoFechar, aoSalvar }: { aberto: boolean; aoFechar: () => void; aoSalvar: () => void }) {
  const avisos = useAvisos();
  const [nome, setNome] = useState('');
  const [login, setLogin] = useState('');
  const [senha, setSenha] = useState('');
  const [perfil, setPerfil] = useState<Perfil>('OPERADOR');
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (!aberto) return;
    setNome('');
    setLogin('');
    setSenha('');
    setPerfil('OPERADOR');
    setErros({});
  }, [aberto]);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const novos: Record<string, string> = {};
    if (!nome.trim()) novos.nome = 'Informe o nome';
    const el = erroLogin(login);
    if (el) novos.login = el;
    const es = erroSenha(senha);
    if (es) novos.senha = es;
    setErros(novos);
    if (Object.keys(novos).length > 0) return;

    setSalvando(true);
    try {
      await api('POST', '/api/usuarios', { nome: nome.trim(), login: normalizarLogin(login), senha, perfil });
      avisos.sucesso(`Usuário ${normalizarLogin(login)} criado`);
      aoSalvar();
    } catch (x) {
      if (x instanceof ErroApi) {
        const porCampo = x.porCampo();
        // Login repetido: a API devolve 409 sem campo.
        if (x.status === 409 && !porCampo.login) porCampo.login = 'Esse login já existe. Escolha outro.';
        setErros(porCampo);
      }
      avisos.erro(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal
      aberto={aberto}
      titulo="Novo usuário"
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao type="submit" form="form-novo-usuario" carregando={salvando}>
            Criar usuário
          </Botao>
        </>
      }
    >
      <form id="form-novo-usuario" className="formulario" onSubmit={salvar} noValidate>
        <Campo rotulo="Nome" value={nome} onChange={(e) => setNome(e.target.value)} erro={erros.nome} maxLength={100} autoFocus required />
        <Campo
          rotulo="Login"
          value={login}
          onChange={(e) => setLogin(e.target.value)}
          erro={erros.login}
          dica="O que a pessoa digita para entrar. Ex.: maria"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="off"
          maxLength={40}
          required
        />
        <Campo
          rotulo="Senha"
          type="password"
          value={senha}
          onChange={(e) => setSenha(e.target.value)}
          erro={erros.senha}
          dica="Pelo menos 8 caracteres. Passe para a pessoa e peça para guardar."
          autoComplete="new-password"
          required
        />
        <EscolhaPerfil valor={perfil} aoMudar={setPerfil} erro={erros.perfil} />
      </form>
    </Modal>
  );
}

// ---------- editar usuário ----------

interface PropsEditar {
  usuario: Usuario | null;
  euId: string;
  todos: readonly Usuario[];
  aoFechar: () => void;
  aoSalvar: () => void;
}

function ModalEditarUsuario({ usuario, euId, todos, aoFechar, aoSalvar }: PropsEditar) {
  const avisos = useAvisos();
  const [nome, setNome] = useState(usuario?.nome ?? '');
  const [perfil, setPerfil] = useState<Perfil>(usuario?.perfil ?? 'OPERADOR');
  const [senha, setSenha] = useState('');
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  const [confirmarDesativar, setConfirmarDesativar] = useState(false);
  const [mudandoAcesso, setMudandoAcesso] = useState(false);

  if (!usuario) return <Modal aberto={false} titulo="" aoFechar={aoFechar}>{null}</Modal>;
  const u = usuario;
  const ehEu = u.id === euId;
  const tirarAdmin = podeTirarAdmin(u, euId, todos);
  const bloqueados: Perfil[] = tirarAdmin.pode ? [] : PERFIS.filter((p) => p !== 'ADMIN');

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const novos: Record<string, string> = {};
    if (!nome.trim()) novos.nome = 'Informe o nome';
    if (senha) {
      const es = erroSenha(senha);
      if (es) novos.senha = es;
    }
    setErros(novos);
    if (Object.keys(novos).length > 0) return;
    const corpo = mudancasUsuario(u, { nome, perfil, senha });
    if (Object.keys(corpo).length === 0) {
      aoFechar();
      return;
    }
    setSalvando(true);
    try {
      await api('PATCH', `/api/usuarios/${u.id}`, corpo);
      avisos.sucesso(corpo.senha && !ehEu ? 'Usuário salvo. A pessoa vai precisar entrar de novo.' : 'Usuário salvo');
      aoSalvar();
    } catch (x) {
      if (x instanceof ErroApi) setErros(x.porCampo());
      avisos.erro(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  async function mudarAcesso(ativo: boolean) {
    setMudandoAcesso(true);
    try {
      await api('PATCH', `/api/usuarios/${u.id}`, { ativo });
      avisos.sucesso(ativo ? `${u.nome} pode entrar de novo` : `${u.nome} desativado`);
      aoSalvar();
    } catch (x) {
      avisos.erro(mensagemDeErro(x));
    } finally {
      setMudandoAcesso(false);
      setConfirmarDesativar(false);
    }
  }

  return (
    <Modal
      aberto
      titulo={`Editar ${u.nome}`}
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao type="submit" form="form-editar-usuario" carregando={salvando}>
            Salvar
          </Botao>
        </>
      }
    >
      <form id="form-editar-usuario" className="formulario" onSubmit={salvar} noValidate>
        <p className="texto-suave">
          Login: <strong className="numero">{u.login}</strong> (não muda)
        </p>
        <Campo rotulo="Nome" value={nome} onChange={(e) => setNome(e.target.value)} erro={erros.nome} maxLength={100} required />
        <EscolhaPerfil valor={perfil} aoMudar={setPerfil} bloqueados={bloqueados} motivoBloqueio={tirarAdmin.motivo} erro={erros.perfil} />
        <Campo
          rotulo="Nova senha"
          type="password"
          value={senha}
          onChange={(e) => setSenha(e.target.value)}
          erro={erros.senha}
          dica={ehEu ? 'Deixe vazio para manter a sua senha.' : 'Deixe vazio para manter. Ao trocar, a pessoa sai e entra de novo.'}
          autoComplete="new-password"
        />

        <div className={css.zonaAcesso}>
          <h3>Acesso</h3>
          {u.ativo ? (
            ehEu ? (
              <p className="texto-suave">Você não pode desativar o seu próprio acesso.</p>
            ) : !tirarAdmin.pode ? (
              <p className="texto-suave">{tirarAdmin.motivo}</p>
            ) : confirmarDesativar ? (
              <>
                <p>
                  <strong>{u.nome}</strong> não vai mais conseguir entrar. O histórico dele continua guardado. Desativar?
                </p>
                <div className="botoes">
                  <Botao variante="perigo" carregando={mudandoAcesso} onClick={() => mudarAcesso(false)}>
                    Sim, desativar
                  </Botao>
                  <Botao variante="discreto" onClick={() => setConfirmarDesativar(false)}>
                    Não
                  </Botao>
                </div>
              </>
            ) : (
              <div className="botoes">
                <Botao variante="perigo" onClick={() => setConfirmarDesativar(true)}>
                  Desativar acesso
                </Botao>
              </div>
            )
          ) : (
            <>
              <p className="texto-suave">Desativado: não consegue entrar.</p>
              <div className="botoes">
                <Botao variante="secundario" carregando={mudandoAcesso} onClick={() => mudarAcesso(true)}>
                  Reativar acesso
                </Botao>
              </div>
            </>
          )}
        </div>
      </form>
    </Modal>
  );
}
