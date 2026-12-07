import { NOME_EMPRESA } from '../../marca.ts';
import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { Aviso, Botao, Campo } from '../../componentes/index.ts';
import { mensagemDeErro } from '../../api/cliente.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { destinoAposLogin, type EstadoLogin } from '../../sessao/destino.ts';
import { LOGINS_DEMO } from '@frutas/api-navegador/logins';
import { BotaoTema } from '../../tema/BotaoTema.tsx';

const DEMO = import.meta.env.VITE_DEMO_NAVEGADOR === '1';

/** Rota /login */
export function PaginaLogin() {
  const { usuario, entrar } = useSessao();
  const navegar = useNavigate();
  const local = useLocation();
  const estado = local.state as EstadoLogin | null;

  const [login, setLogin] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  if (usuario) return <Navigate to={destinoAposLogin(estado, usuario.id)} replace />;

  async function enviar(e: FormEvent) {
    e.preventDefault();
    await entrarCom(login, senha);
  }

  async function entrarCom(login: string, senha: string) {
    if (!login.trim() || !senha) {
      setErro('Preencha login e senha.');
      return;
    }
    setEnviando(true);
    setErro(null);
    try {
      const u = await entrar(login.trim(), senha);
      navegar(destinoAposLogin(estado, u.id), { replace: true });
    } catch (x) {
      setErro(mensagemDeErro(x));
      setEnviando(false);
    }
  }

  return (
    <main className="login">
      <aside className="login__lado" aria-hidden="true">
        <img className="login__logo" src={`${import.meta.env.BASE_URL}logo-ck-frutas.svg`} alt="" />
        <p className="login__frase">Caixa, fiado do atacado e estoque no mesmo lugar.</p>
        <p className="login__rodape">Funciona no balcão mesmo sem internet.</p>
      </aside>
      <div className="login__form-area">
      <BotaoTema className="botao-tema login__tema" />
      <div className="login__painel">
        <div className="login__marca">
          <img className="login__fruta" src={`${import.meta.env.BASE_URL}marca-ck-simples.svg`} alt="" />
          <span>{NOME_EMPRESA}</span>
        </div>
        <h1 className="login__titulo">Entrar</h1>
        <p className="login__chamada">Use o login e a senha que a administração cadastrou para você.</p>
        <form onSubmit={enviar} className="formulario" noValidate>
          <Campo
            rotulo="Login"
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            autoFocus
          />
          <Campo rotulo="Senha" type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password" />
          {erro && <Aviso tipo="erro">{erro}</Aviso>}
          <Botao type="submit" tamanho="grande" cheio carregando={enviando}>
            Entrar
          </Botao>
        </form>
        {DEMO && (
          <section className="login__demo" aria-label="Entrar na demonstração">
            <h2>Demonstração: entre como</h2>
            {LOGINS_DEMO.map((l) => (
              <button
                key={l.login}
                type="button"
                className="login__demo-opcao"
                disabled={enviando}
                onClick={() => {
                  setLogin(l.login);
                  setSenha(l.senha);
                  void entrarCom(l.login, l.senha);
                }}
              >
                <strong>{l.nome}</strong>
                <span>{l.papel}</span>
              </button>
            ))}
            <p>
              Ou digite o login (<code>ketlyn</code>, <code>bruna</code>, <code>joana</code>) com a senha <code>demo-1234</code>.
            </p>
          </section>
        )}
      </div>
      </div>
    </main>
  );
}
