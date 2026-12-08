/**
 * Roteamento central. Cada módulo exporta suas páginas em src/paginas/<modulo>/index.tsx.
 * Para criar uma sub-rota nova num módulo, exporte a página no index.tsx do módulo e adicione a linha aqui.
 */
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router';
import { EmConstrucao } from './componentes/index.ts';
import { Layout } from './layout/Layout.tsx';
import { PaginaPedidos } from './paginas/pedidos/index.tsx';
import { ExigirLogin, ExigirPermissao } from './sessao/Guardas.tsx';
import { useSessao } from './sessao/sessao.tsx';
import { paginaInicial } from './sessao/destino.ts';
import { PaginaLogin } from './paginas/login/index.tsx';
import { PaginaInicio } from './paginas/inicio/index.tsx';
import { PaginaFiado, PaginaLancarEntrega, PaginaReceberPagamento } from './paginas/fiado/index.tsx';
import { PaginaCliente, PaginaClientes, PaginaNovoCliente } from './paginas/clientes/index.tsx';
import { PaginaNovoProduto, PaginaProduto, PaginaProdutos } from './paginas/produtos/index.tsx';
import { PaginaLivrinho } from './paginas/livrinho/index.tsx';
import { PaginaEstoque, PaginaLancarCompra } from './paginas/estoque/index.tsx';
import { PaginaUsuarios } from './paginas/usuarios/index.tsx';
import { PaginaCaixa, PaginaVendas } from './paginas/caixa/index.tsx';
import { PaginaRelatorios } from './paginas/relatorios/index.tsx';
import { PaginaConfiguracoes } from './paginas/configuracoes/index.tsx';
import { PaginaCupons } from './paginas/cupons/index.tsx';
import { PaginaAviseMe } from './paginas/avise-me/index.tsx';
import { PaginaDespesas } from './paginas/despesas/index.tsx';
import { PaginaConfiguracaoFiscal, PaginaNotasFiscais } from './paginas/fiscal/index.tsx';

export function Rotas() {
  return (
    <Routes>
      <Route path="/login" element={<PaginaLogin />} />
      <Route
        element={
          <ExigirLogin>
            <Outlet />
          </ExigirLogin>
        }
      >
        {/* Modo caixa (doc 18 etapa A): tela cheia, sem o menu e a barra da retaguarda. */}
        <Route path="caixa" element={<ExigirPermissao acao="venda.registrar"><PaginaCaixa /></ExigirPermissao>} />

        <Route element={<CascaRetaguarda />}>
          <Route index element={<PaginaInicio />} />

          <Route path="vendas" element={<ExigirPermissao acao="consulta.vendas"><PaginaVendas /></ExigirPermissao>} />
          <Route path="pedidos" element={<ExigirPermissao acao="pedido.gerenciar"><PaginaPedidos /></ExigirPermissao>} />

          <Route path="fiado" element={<ExigirPermissao acao="consulta.fiado"><PaginaFiado /></ExigirPermissao>} />
          <Route path="fiado/entrega" element={<ExigirPermissao acao="atacado.lancar_entrega"><PaginaLancarEntrega /></ExigirPermissao>} />
          <Route path="fiado/pagamento" element={<ExigirPermissao acao="fiado.receber_pagamento"><PaginaReceberPagamento /></ExigirPermissao>} />

          <Route path="clientes" element={<ExigirPermissao acao="consulta.fiado"><PaginaClientes /></ExigirPermissao>} />
          <Route path="clientes/novo" element={<ExigirPermissao acao="cliente.editar"><PaginaNovoCliente /></ExigirPermissao>} />
          <Route path="clientes/:id" element={<ExigirPermissao acao="consulta.fiado"><PaginaCliente /></ExigirPermissao>} />

          <Route path="produtos" element={<ExigirPermissao acao="consulta.catalogo"><PaginaProdutos /></ExigirPermissao>} />
          <Route path="produtos/novo" element={<ExigirPermissao acao="produto.editar"><PaginaNovoProduto /></ExigirPermissao>} />
          <Route path="produtos/:id" element={<ExigirPermissao acao="consulta.catalogo"><PaginaProduto /></ExigirPermissao>} />

          <Route path="livrinho" element={<ExigirPermissao acao="consulta.catalogo"><PaginaLivrinho /></ExigirPermissao>} />

          <Route path="estoque" element={<ExigirPermissao acao="consulta.catalogo"><PaginaEstoque /></ExigirPermissao>} />
          <Route path="estoque/compra" element={<ExigirPermissao acao="estoque.compra"><PaginaLancarCompra /></ExigirPermissao>} />

          <Route path="relatorios" element={<ExigirPermissao acao="consulta.relatorios"><PaginaRelatorios /></ExigirPermissao>} />

          <Route path="usuarios" element={<ExigirPermissao acao="usuario.gerenciar"><PaginaUsuarios /></ExigirPermissao>} />
          <Route path="cupons" element={<ExigirPermissao acao="cupom.gerenciar"><PaginaCupons /></ExigirPermissao>} />
          <Route path="configuracoes" element={<ExigirPermissao acao="loja.configurar"><PaginaConfiguracoes /></ExigirPermissao>} />

          <Route path="avise-me" element={<ExigirPermissao acao="pedido.gerenciar"><PaginaAviseMe /></ExigirPermissao>} />
          <Route path="despesas" element={<ExigirPermissao acao="consulta.relatorios"><PaginaDespesas /></ExigirPermissao>} />

          <Route path="notas" element={<ExigirPermissao acao="fiscal.consultar"><PaginaNotasFiscais /></ExigirPermissao>} />
          <Route path="notas/configuracao" element={<ExigirPermissao acao="fiscal.configurar"><PaginaConfiguracaoFiscal /></ExigirPermissao>} />

          <Route path="*" element={<EmConstrucao titulo="Página não encontrada" voltarPara="/" descricao="Confira o endereço ou use o menu." />} />
        </Route>
      </Route>
    </Routes>
  );
}

/**
 * Menu lateral + barra do topo. O "/" do perfil que trabalha no balcão (OPERADOR) vai direto ao caixa, sem
 * desenhar a retaguarda antes (ver paginaInicial).
 */
function CascaRetaguarda() {
  const { usuario } = useSessao();
  const { pathname } = useLocation();
  if (pathname === '/' && usuario && paginaInicial(usuario.perfil) !== '/') return <Navigate to={paginaInicial(usuario.perfil)} replace />;
  return <Layout />;
}
