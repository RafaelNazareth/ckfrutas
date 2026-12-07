import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { comQuery } from '../../api/cliente.ts';
import type { Cliente, SaldoCliente } from '../../api/tipos.ts';
import { Aviso, Botao, BotaoLink, CabecalhoPagina, Campo, Carregando, Tabela } from '../../componentes/index.ts';
import { formatarDinheiro } from '../../formatos.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { Segmento } from '../fiado/CampoQuando.tsx';
import { Iniciais, TagTipo } from '../fiado/SeletorCliente.tsx';
import css from '../fiado/fiado.module.css';
import { ImportarClientes } from './ImportarClientes.tsx';

type Filtro = '' | 'ATACADO' | 'VAREJO';

/** Rota /clientes — lista, busca e filtro Atacado/Varejo, com o saldo do fiado. `?importar=planilha`: importação (doc 23). */
export function PaginaClientes() {
  const [params] = useSearchParams();
  return params.get('importar') ? <ImportarClientes /> : <ListaDeClientes />;
}

function ListaDeClientes() {
  const { pode } = useSessao();
  const navegar = useNavigate();
  const [busca, setBusca] = useState('');
  const [buscaAtiva, setBuscaAtiva] = useState('');
  const [tipo, setTipo] = useState<Filtro>('');
  const [inativos, setInativos] = useState(false);

  // Espera parar de digitar para buscar na API.
  useEffect(() => {
    const t = setTimeout(() => setBuscaAtiva(busca.trim()), 300);
    return () => clearTimeout(t);
  }, [busca]);

  const { dados, erro, carregando, recarregar } = useConsulta<Cliente[]>(
    comQuery('/api/clientes', { busca: buscaAtiva, tipo, incluirInativos: inativos ? 'true' : undefined }),
  );
  const { dados: saldos } = useConsulta<SaldoCliente[]>('/api/fiado/saldos');
  const saldoPorId = useMemo(() => new Map((saldos ?? []).map((s) => [s.clienteId, s.saldoCentavos])), [saldos]);

  return (
    <>
      <CabecalhoPagina
        titulo="Clientes"
        subtitulo="Atacado e varejo. Toque no cliente para ver o extrato."
        acoes={
          pode('cliente.editar') && (
            <>
              <BotaoLink para="/clientes?importar=planilha" variante="secundario" icone="lista">
                Importar planilha
              </BotaoLink>
              <BotaoLink para="/clientes/novo" icone="mais">
                Novo cliente
              </BotaoLink>
            </>
          )
        }
      />

      <section className={`painel ${css.painelLista}`}>
        <div className="painel__cabecalho">
          <h2 className="painel__titulo">Cadastro de clientes</h2>
          {dados && (
            <span className={css.contagem}>
              {dados.length} {dados.length === 1 ? 'cliente' : 'clientes'}
            </span>
          )}
        </div>
        <div className={css.filtros}>
          <Campo rotulo="Buscar" type="search" placeholder="Nome, responsável ou telefone" value={busca} onChange={(e) => setBusca(e.target.value)} />
          <fieldset className={css.segmentos}>
            <legend className="so-tela-grande">Tipo</legend>
            {(
              [
                ['', 'Todos'],
                ['ATACADO', 'Atacado'],
                ['VAREJO', 'Varejo'],
              ] as const
            ).map(([v, r]) => (
              <Segmento key={v} ativo={tipo === v} onClick={() => setTipo(v)}>
                {r}
              </Segmento>
            ))}
          </fieldset>
          <label className={css.marcador}>
            <input type="checkbox" checked={inativos} onChange={(e) => setInativos(e.target.checked)} /> Mostrar inativos
          </label>
        </div>

        {erro ? (
          <div className="painel__corpo">
            <Aviso tipo="erro" acao={<Botao variante="secundario" onClick={recarregar}>Tentar de novo</Botao>}>
              {erro}
            </Aviso>
          </div>
        ) : carregando && !dados ? (
          <div className="painel__corpo">
            <Carregando texto="Buscando clientes…" />
          </div>
        ) : (
          <Tabela
            linhas={dados}
            chave={(c) => c.id}
            aoClicarLinha={(c) => navegar(`/clientes/${c.id}`)}
            vazio={buscaAtiva || tipo ? 'Nenhum cliente encontrado.' : 'Nenhum cliente cadastrado ainda.'}
            colunas={[
              {
                titulo: 'Cliente',
                celula: (c) => (
                  <span className={css.nomeCliente}>
                    <Iniciais nome={c.nome} />
                    {c.nome}
                  </span>
                ),
              },
              { titulo: 'Tipo', celula: (c) => <TagTipo tipo={c.tipo} inativo={!c.ativo} /> },
              { titulo: 'Responsável', celula: (c) => c.responsavel ?? '', esconderNoCelular: true },
              { titulo: 'Telefone', celula: (c) => <span className="numero">{c.telefone ?? ''}</span>, esconderNoCelular: true },
              {
                titulo: 'Saldo',
                alinhar: 'direita',
                celula: (c) => {
                  const s = saldoPorId.get(c.id) ?? 0;
                  if (s > 0) return <strong className="texto-divida numero">{formatarDinheiro(s)}</strong>;
                  if (s < 0) return <span className="texto-ok numero">Crédito {formatarDinheiro(-s)}</span>;
                  return <span className="texto-suave">—</span>;
                },
              },
            ]}
          />
        )}
      </section>
    </>
  );
}
