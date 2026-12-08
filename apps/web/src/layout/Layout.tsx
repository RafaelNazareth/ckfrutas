import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import type { Acao } from '@frutas/dominio';
import { Icone, type NomeIcone } from '../componentes/Icone.tsx';
import { useSessao } from '../sessao/sessao.tsx';
import { dataPorExtenso, iniciais } from '../formatos.ts';
import { NOME_EMPRESA } from '../marca.ts';
import { paginaInicial } from '../sessao/destino.ts';
import { useNovosPedidos } from './useNovosPedidos.ts';
import { BotaoTema } from '../tema/BotaoTema.tsx';
import { ModalMinhaSenha } from '../paginas/configuracoes/index.tsx';

interface ItemMenu {
  para: string;
  rotulo: string;
  icone: NomeIcone;
  /** Só aparece para quem tem essa permissão. */
  acao: Acao;
}

interface GrupoMenu {
  titulo: string;
  itens: readonly ItemMenu[];
}

/** Menu principal, em grupos. A ordem segue o uso do dia a dia (fiado do atacado é o maior público). */
export const GRUPOS_MENU: readonly GrupoMenu[] = [
  {
    titulo: 'Dia a dia',
    itens: [
      { para: '/', rotulo: 'Painel', icone: 'painel', acao: 'consulta.catalogo' },
      { para: '/caixa', rotulo: 'Caixa', icone: 'carrinho', acao: 'venda.registrar' },
      { para: '/vendas', rotulo: 'Vendas do dia', icone: 'dinheiro', acao: 'consulta.vendas' },
      { para: '/pedidos', rotulo: 'Pedidos do site', icone: 'caminhao', acao: 'pedido.gerenciar' },
      { para: '/relatorios', rotulo: 'Relatórios', icone: 'grafico', acao: 'consulta.relatorios' },
      { para: '/avise-me', rotulo: 'Avise-me', icone: 'lista', acao: 'pedido.gerenciar' },
    ],
  },
  {
    titulo: 'Atacado',
    itens: [
      { para: '/fiado', rotulo: 'Fiado', icone: 'caderno', acao: 'consulta.fiado' },
      { para: '/clientes', rotulo: 'Clientes', icone: 'pessoas', acao: 'consulta.fiado' },
    ],
  },
  {
    titulo: 'Mercadoria',
    itens: [
      { para: '/produtos', rotulo: 'Produtos', icone: 'maca', acao: 'consulta.catalogo' },
      // Livrinho saiu do menu (11/11/2026, simplificar): abre pelo botão "Livrinho" em Produtos.
      { para: '/estoque', rotulo: 'Estoque', icone: 'caixa', acao: 'consulta.catalogo' },
    ],
  },
  {
    titulo: 'Administração',
    itens: [
      { para: '/usuarios', rotulo: 'Usuários', icone: 'chave', acao: 'usuario.gerenciar' },
      { para: '/cupons', rotulo: 'Cupons do site', icone: 'etiqueta', acao: 'cupom.gerenciar' },
      { para: '/configuracoes', rotulo: 'Dados da loja', icone: 'casa', acao: 'loja.configurar' },
      { para: '/despesas', rotulo: 'Despesas', icone: 'dinheiro', acao: 'consulta.relatorios' },
      { para: '/notas', rotulo: 'Notas fiscais', icone: 'lista', acao: 'fiscal.consultar' },
    ],
  },
];

/** Lista plana (compatibilidade com quem importava MENU). */
export const MENU: readonly ItemMenu[] = GRUPOS_MENU.flatMap((g) => g.itens);

const NOME_PERFIL = { ADMIN: 'Administração', OPERADOR: 'Operação', CONSULTA: 'Só consulta' } as const;

export function Layout() {
  const { usuario, pode, sair } = useSessao();
  const [senhaAberta, setSenhaAberta] = useState(false);
  const [menuAberto, setMenuAberto] = useState(false);
  const local = useLocation();
  const online = useOnline();
  const novosPedidos = useNovosPedidos(pode('pedido.gerenciar'), local.pathname);

  const botaoMenu = useRef<HTMLButtonElement>(null);

  // Fecha o menu do celular ao trocar de página.
  useEffect(() => setMenuAberto(false), [local.pathname]);

  // Esc fecha o menu do celular e devolve o foco ao botão ☰.
  useEffect(() => {
    if (!menuAberto) return;
    function teclas(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      setMenuAberto(false);
      botaoMenu.current?.focus();
    }
    document.addEventListener('keydown', teclas);
    return () => document.removeEventListener('keydown', teclas);
  }, [menuAberto]);

  function fecharMenu() {
    setMenuAberto(false);
    botaoMenu.current?.focus();
  }

  // Quem entra direto no caixa (OPERADOR) não tem painel: o "/" o manda de volta ao caixa.
  const temPainel = usuario ? paginaInicial(usuario.perfil) === '/' : true;
  const grupos = GRUPOS_MENU.map((g) => ({ ...g, itens: g.itens.filter((i) => pode(i.acao) && (i.para !== '/' || temPainel)) })).filter(
    (g) => g.itens.length > 0,
  );

  return (
    <div className={`casca${menuAberto ? ' casca--menu-aberto' : ''}`}>
      <a className="pular-para-conteudo" href="#conteudo">
        Ir para o conteúdo
      </a>

      <nav id="menu-principal" className="menu" aria-label="Menu principal">
        <Link to="/" className="menu__marca">
          <Marca />
        </Link>
        <div className="menu__grupos">
          {grupos.map((g) => (
            <div key={g.titulo} className="menu__grupo">
              <p className="menu__grupo-titulo">{g.titulo}</p>
              <ul className="menu__lista">
                {g.itens.map((i) => (
                  <li key={i.para}>
                    <NavLink to={i.para} end={i.para === '/'} className="menu__item">
                      <Icone nome={i.icone} tamanho={20} />
                      <span>{i.rotulo}</span>
                      {i.para === '/pedidos' && novosPedidos > 0 && (
                        <span className="menu__selo" aria-label={`${novosPedidos} novos para separar`}>
                          {novosPedidos}
                        </span>
                      )}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        {usuario && (
          <div className="menu__usuario">
            <span className="menu__avatar" aria-hidden="true">
              {iniciais(usuario.nome)}
            </span>
            <button type="button" className="menu__quem" onClick={() => setSenhaAberta(true)} title="Trocar minha senha">
              <span className="menu__nome">{usuario.nome}</span>
              <span className="menu__perfil">{NOME_PERFIL[usuario.perfil]} · trocar senha</span>
            </button>
            <button type="button" className="menu__sair" onClick={() => void sair()} aria-label="Sair" title="Sair">
              <Icone nome="sair" tamanho={20} />
            </button>
          </div>
        )}
      </nav>
      <div className="menu__fundo" onClick={fecharMenu} aria-hidden="true" />
      <ModalMinhaSenha aberto={senhaAberta} aoFechar={() => setSenhaAberta(false)} />

      <div className="area">
        <header className="barra-topo">
          <button
            ref={botaoMenu}
            type="button"
            className="barra-topo__menu"
            onClick={() => setMenuAberto((v) => !v)}
            aria-expanded={menuAberto}
            aria-controls="menu-principal"
            aria-label={menuAberto ? 'Fechar menu' : 'Abrir menu'}
          >
            <Icone nome={menuAberto ? 'fechar' : 'menu'} tamanho={24} />
          </button>
          <span className="barra-topo__marca">
            <Marca />
          </span>
          <p className="barra-topo__data">
            <Icone nome="calendario" tamanho={18} />
            <span>{dataPorExtenso()}</span>
          </p>
          <div className="barra-topo__direita">
            <span className={`conexao${online ? '' : ' conexao--fora'}`} role="status">
              <Icone nome={online ? 'nuvem' : 'semNuvem'} tamanho={18} />
              {online ? 'Conectado' : 'Sem internet'}
            </span>
            <BotaoTema className="botao-tema" />
            {pode('venda.registrar') && local.pathname !== '/caixa' && (
              <Link to="/caixa" className="botao botao--primario barra-topo__caixa">
                <Icone nome="carrinho" tamanho={18} />
                <span>Abrir caixa</span>
              </Link>
            )}
          </div>
        </header>

        <main id="conteudo" className="conteudo" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}

/** Marca da loja. `sub` troca a linha de baixo (o caixa usa "Caixa"). */
export function Marca({ sub = 'Gestão da loja' }: { sub?: string }) {
  return (
    <span className="marca">
      <img className="marca__fruta" src={`${import.meta.env.BASE_URL}marca-ck-simples.svg`} alt="" />
      <span className="marca__textos">
        <span className="marca__texto">{NOME_EMPRESA}</span>
        <span className="marca__sub">{sub}</span>
      </span>
    </span>
  );
}

function assinarConexao(aviso: () => void) {
  window.addEventListener('online', aviso);
  window.addEventListener('offline', aviso);
  return () => {
    window.removeEventListener('online', aviso);
    window.removeEventListener('offline', aviso);
  };
}

function useOnline(): boolean {
  return useSyncExternalStore(assinarConexao, () => navigator.onLine, () => true);
}
