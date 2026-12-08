import { useState, type FormEvent } from 'react';
import { api, ErroApi, mensagemDeErro } from '../../api/cliente.ts';
import { Aviso, Botao, CabecalhoPagina, Campo, CampoDinheiro, Carregando, Modal, Selecao, Tabela, useAvisos, type Coluna } from '../../componentes/index.ts';
import { useConsulta } from '../../ganchos/useConsulta.ts';
import { formatarDinheiro } from '../../formatos.ts';
import { resumoCupom, type Cupom } from './logica.ts';

/** Rota /cupons — cupons de desconto do site (doc 32 item K). Só quem tem `cupom.gerenciar` (ADMIN). */
export function PaginaCupons() {
  const avisos = useAvisos();
  const { dados, erro, carregando, recarregar } = useConsulta<{ cupons: Cupom[] }>('/api/cupons');
  const [novo, setNovo] = useState(false);

  async function mudarAtivo(c: Cupom) {
    try {
      await api('POST', `/api/cupons/${c.id}/ativo`, { ativo: !c.ativo });
      avisos.sucesso(`Cupom ${c.codigo} ${c.ativo ? 'desativado' : 'ativado'}.`);
      recarregar();
    } catch (e) {
      avisos.erro(mensagemDeErro(e));
    }
  }

  const colunas: Coluna<Cupom>[] = [
    { titulo: 'Código', celula: (c) => <strong>{c.codigo}</strong> },
    { titulo: 'Regra', celula: (c) => <span>{resumoCupom(c)}{c.descricao ? <span className="texto-suave"> — {c.descricao}</span> : null}</span> },
    { titulo: 'Desconto dado', celula: (c) => formatarDinheiro(c.descontoDadoCentavos), esconderNoCelular: true },
    {
      titulo: 'Situação',
      celula: (c) => (
        <Botao variante="discreto" onClick={() => void mudarAtivo(c)} title={c.ativo ? 'Desativar' : 'Ativar'}>
          <span className={`selo ${c.ativo ? 'selo--ok' : 'selo--perigo'}`}>{c.ativo ? 'Ativo' : 'Desativado'}</span>
        </Botao>
      ),
    },
  ];

  return (
    <>
      <CabecalhoPagina
        titulo="Cupons do site"
        subtitulo="Códigos de desconto que o cliente digita ao finalizar a compra no site. O desconto vale só sobre os produtos."
        acoes={<Botao icone="mais" onClick={() => setNovo(true)}>Novo cupom</Botao>}
      />
      {carregando && !dados && <Carregando texto="Buscando cupons…" />}
      {erro && <Aviso tipo="erro" acao={<Botao variante="discreto" onClick={recarregar}>Tentar de novo</Botao>}>{erro}</Aviso>}
      {dados && (
        <section className="painel">
          <Tabela colunas={colunas} linhas={dados.cupons} chave={(c) => c.id} vazio="Nenhum cupom ainda. Crie o primeiro." />
        </section>
      )}
      <ModalNovoCupom
        aberto={novo}
        aoFechar={() => setNovo(false)}
        aoSalvar={() => {
          setNovo(false);
          recarregar();
        }}
      />
    </>
  );
}

function ModalNovoCupom({ aberto, aoFechar, aoSalvar }: { aberto: boolean; aoFechar: () => void; aoSalvar: () => void }) {
  const avisos = useAvisos();
  const [codigo, setCodigo] = useState('');
  const [descricao, setDescricao] = useState('');
  const [tipo, setTipo] = useState<'PERCENTUAL' | 'VALOR'>('PERCENTUAL');
  const [percentual, setPercentual] = useState('10');
  const [valorFixo, setValorFixo] = useState<number | null>(null);
  const [minimo, setMinimo] = useState<number | null>(null);
  const [ate, setAte] = useState('');
  const [limite, setLimite] = useState('');
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const valor = tipo === 'PERCENTUAL' ? Number(percentual) : (valorFixo ?? 0);
    setSalvando(true);
    setErros({});
    try {
      await api('POST', '/api/cupons', {
        codigo,
        descricao: descricao || null,
        tipo,
        valor,
        pedidoMinimoCentavos: minimo ?? 0,
        validoDe: null,
        validoAte: ate || null,
        limiteUsos: limite ? Number(limite) : null,
      });
      avisos.sucesso(`Cupom ${codigo.toUpperCase()} criado.`);
      setCodigo('');
      setDescricao('');
      setAte('');
      setLimite('');
      aoSalvar();
    } catch (err) {
      if (err instanceof ErroApi) setErros(err.porCampo());
      avisos.erro(mensagemDeErro(err));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal aberto={aberto} aoFechar={aoFechar} titulo="Novo cupom">
      <form className="formulario" onSubmit={salvar} noValidate>
        <Campo rotulo="Código" value={codigo} onChange={(e) => setCodigo(e.target.value.toUpperCase())} dica="Letras e números, ex.: NATAL10" erro={erros.codigo} required />
        <Campo rotulo="Descrição (aparece no site)" value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Desconto de Natal" />
        <Selecao
          rotulo="Tipo de desconto"
          value={tipo}
          onChange={(e) => setTipo(e.target.value as 'PERCENTUAL' | 'VALOR')}
          opcoes={[
            { valor: 'PERCENTUAL', rotulo: 'Porcentagem (%)' },
            { valor: 'VALOR', rotulo: 'Valor fixo (R$)' },
          ]}
        />
        {tipo === 'PERCENTUAL' ? (
          <Campo rotulo="Desconto (%)" inputMode="numeric" value={percentual} onChange={(e) => setPercentual(e.target.value.replace(/\D/g, ''))} dica="De 1 a 90." erro={erros.valor} />
        ) : (
          <CampoDinheiro rotulo="Desconto" valor={valorFixo} aoMudar={setValorFixo} erro={erros.valor} />
        )}
        <div className="formulario__linha">
          <CampoDinheiro rotulo="Pedido mínimo" valor={minimo} aoMudar={setMinimo} dica="Vazio = qualquer valor." />
          <Campo rotulo="Vale até" type="date" value={ate} onChange={(e) => setAte(e.target.value)} dica="Vazio = sem prazo." />
          <Campo rotulo="Limite de usos" inputMode="numeric" value={limite} onChange={(e) => setLimite(e.target.value.replace(/\D/g, ''))} dica="Vazio = sem limite." />
        </div>
        <div>
          <Botao type="submit" carregando={salvando}>Criar cupom</Botao>
        </div>
      </form>
    </Modal>
  );
}
