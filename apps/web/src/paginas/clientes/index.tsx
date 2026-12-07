/**
 * Módulo CLIENTES. Rotas (src/rotas.tsx):
 *   /clientes      → PaginaClientes (lista, busca, filtro, saldo)     API: GET /api/clientes, /api/fiado/saldos
 *   /clientes/novo → PaginaNovoCliente                                  API: POST /api/clientes
 *   /clientes/:id  → PaginaCliente (saldo, extrato ?semana=, histórico ?aba=historico, dados ?aba=dados)
 */
import { useNavigate } from 'react-router';
import { CabecalhoPagina } from '../../componentes/index.ts';
import { FormCliente } from './FormCliente.tsx';

export { PaginaClientes } from './ListaClientes.tsx';
export { PaginaCliente } from './FichaCliente.tsx';

/** Rota /clientes/novo — cadastro (permissão cliente.editar). Depois de salvar abre a ficha do cliente. */
export function PaginaNovoCliente() {
  const navegar = useNavigate();
  return (
    <>
      <CabecalhoPagina titulo="Novo cliente" subtitulo="Cadastro para lançar entregas e pagamentos." voltarPara="/clientes" />
      <FormCliente aoSalvar={(id) => navegar(`/clientes/${id}`, { replace: true })} aoCancelar={() => navegar('/clientes')} />
    </>
  );
}
