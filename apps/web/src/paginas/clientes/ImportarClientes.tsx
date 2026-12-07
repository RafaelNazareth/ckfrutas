/**
 * /clientes?importar=planilha — importação de clientes do atacado com o saldo do caderno (doc 23; doc 14, dia 7).
 * Cadastro: POST /api/clientes (permissão cliente.editar).
 * Saldo inicial: POST /api/clientes/:id/lancamentos tipo SALDO_INICIAL (permissão fiado.saldo_inicial, só ADMIN).
 * Saldo inicial NUNCA é lançado duas vezes: a prévia e o envio conferem GET /api/clientes/:id/lancamentos antes.
 */
import { useCallback, useState } from 'react';
import {
  analisarPlanilhaClientes,
  cicloSemanal,
  formatarDataBR,
  modeloPlanilhaClientes,
  somarDias,
  type ClienteExistente,
  type ItemPreviaCliente,
  type PreviaClientes,
} from '@frutas/dominio';
import { api, mensagemDeErro } from '../../api/cliente.ts';
import type { Cliente, Lancamento } from '../../api/tipos.ts';
import { Aviso, CabecalhoPagina, Campo } from '../../componentes/index.ts';
import { formatarDinheiro, hojeNaLoja } from '../../formatos.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { meioDiaDaLoja } from '../fiado/logica.ts';
import { AssistenteImportacao, type ColunaModelo } from '../produtos/importacao/AssistenteImportacao.tsx';
import css from '../produtos/importacao/Importacao.module.css';

const COLUNAS: ColunaModelo[] = [
  { nome: 'Nome', obrigatoria: true, explicacao: 'Nome do cliente ou do estabelecimento. É por ele que o sistema reconhece quem já está cadastrado.' },
  { nome: 'Responsável', explicacao: 'Quem recebe ou paga. Opcional.' },
  { nome: 'Telefone', explicacao: 'Telefone ou WhatsApp, como quiser escrever. Opcional.' },
  { nome: 'Endereço', explicacao: 'Endereço de entrega. Opcional.' },
  { nome: 'CPF ou CNPJ', explicacao: 'Opcional. No Excel, formate a coluna como Texto.' },
  { nome: 'Quanto deve', explicacao: 'O que o cliente devia no caderno, ex.: 1.250,00. Vazio ou 0 = não deve nada.' },
  { nome: 'Data do saldo', explicacao: 'Dia em que o caderno foi fechado (dd/mm/aaaa). Vazio = a data escolhida no passo 2.' },
  { nome: 'Observação', explicacao: 'Opcional. Ex.: entregar antes das 10h.' },
  { nome: 'Tipo', explicacao: 'Opcional: atacado ou varejo. Sem a coluna, todos entram como atacado.' },
];

const DESCRICAO_SALDO = 'Saldo do caderno (importado da planilha)';

async function jaTemSaldoInicial(clienteId: string): Promise<boolean> {
  const l = await api<Lancamento[]>('GET', `/api/clientes/${clienteId}/lancamentos`);
  return l.some((x) => x.tipo === 'SALDO_INICIAL');
}

export function ImportarClientes() {
  const { pode } = useSessao();
  const podeSaldo = pode('fiado.saldo_inicial');
  const hoje = hojeNaLoja();
  // Mesmo padrão do "Lançar saldo inicial": a segunda do último fechamento (entra como "saldo anterior" da semana).
  const ultimaSegunda = somarDias(cicloSemanal(hoje).inicio, -1);
  const [dataPadrao, setDataPadrao] = useState(ultimaSegunda);
  const dataValida = /^\d{4}-\d{2}-\d{2}$/.test(dataPadrao) && dataPadrao <= hoje;
  const dataUsada = dataValida ? dataPadrao : ultimaSegunda;

  const analisar = useCallback(
    async (texto: string): Promise<PreviaClientes> => {
      const opcoes = { hoje, dataPadrao: dataUsada, podeLancarSaldo: podeSaldo };
      const lista = await api<Cliente[]>('GET', '/api/clientes?incluirInativos=true');
      const existentes: ClienteExistente[] = lista.map((c) => ({ id: c.id, nome: c.nome, tipo: c.tipo, ativo: c.ativo, temSaldoInicial: null }));
      // 1ª passada: quais clientes já cadastrados vão receber saldo? Só esses precisam ser conferidos.
      const conferir = analisarPlanilhaClientes(texto, existentes, opcoes)
        .itens.filter((i) => i.acao === 'ATUALIZAR' && i.existente)
        .map((i) => i.existente!.id);
      const comSaldo = new Set<string>();
      for (let n = 0; n < conferir.length; n += 6) {
        await Promise.all(
          conferir.slice(n, n + 6).map(async (id) => {
            if (await jaTemSaldoInicial(id)) comSaldo.add(id);
          }),
        );
      }
      const conferidos = new Set(conferir);
      return analisarPlanilhaClientes(
        texto,
        existentes.map((c) => ({ ...c, temSaldoInicial: conferidos.has(c.id) ? comSaldo.has(c.id) : null })),
        opcoes,
      );
    },
    [hoje, dataUsada, podeSaldo],
  );

  async function lancarSaldo(clienteId: string, valorCentavos: number, data: string): Promise<void> {
    await api('POST', `/api/clientes/${clienteId}/lancamentos`, {
      tipo: 'SALDO_INICIAL',
      valorCentavos,
      descricao: DESCRICAO_SALDO,
      ocorridoEm: data === hoje ? undefined : (meioDiaDaLoja(data) ?? undefined),
    });
  }

  async function enviar(i: ItemPreviaCliente): Promise<string | { ignorado: string }> {
    const d = i.dados;
    if (!d) throw new Error('linha sem dados para importar');
    const saldo = d.saldoCentavos && d.dataSaldo ? { valor: d.saldoCentavos, data: d.dataSaldo } : null;

    if (i.acao === 'ATUALIZAR' && i.existente) {
      if (!saldo) return { ignorado: 'Nada a lançar' };
      // Confere de novo na hora: saldo inicial nunca é lançado duas vezes.
      if (await jaTemSaldoInicial(i.existente.id)) return { ignorado: 'Já tinha saldo inicial: não foi lançado de novo' };
      await lancarSaldo(i.existente.id, saldo.valor, saldo.data);
      return `Saldo inicial de ${formatarDinheiro(saldo.valor)} lançado`;
    }

    const { id } = await api<{ id: string }>('POST', '/api/clientes', {
      nome: d.nome,
      tipo: d.tipo,
      responsavel: d.responsavel ?? undefined,
      telefone: d.telefone ?? undefined,
      documento: d.documento ?? undefined,
      endereco: d.endereco ?? undefined,
      observacao: d.observacao ?? undefined,
    });
    if (!saldo) return 'Cadastrado';
    try {
      await lancarSaldo(id, saldo.valor, saldo.data);
    } catch (e) {
      throw new Error(
        `Cliente cadastrado, mas o saldo não foi lançado (${mensagemDeErro(e)}). Envie a planilha de novo: o cliente não é duplicado e o saldo é lançado.`,
      );
    }
    return `Cadastrado com saldo inicial de ${formatarDinheiro(saldo.valor)}`;
  }

  if (!pode('cliente.editar')) {
    return (
      <section>
        <CabecalhoPagina titulo="Importar clientes" voltarPara="/clientes" />
        <Aviso tipo="erro">Seu perfil não pode cadastrar clientes.</Aviso>
      </section>
    );
  }

  return (
    <AssistenteImportacao<ItemPreviaCliente>
      titulo="Importar clientes"
      subtitulo="Passe os clientes do atacado e o que cada um devia no caderno para o sistema."
      voltarPara="/clientes"
      modelo={{
        arquivo: 'modelo-clientes.csv',
        gerar: () => modeloPlanilhaClientes(ultimaSegunda),
        colunas: COLUNAS,
        dica: 'Cliente que já está cadastrado (mesmo nome) não é duplicado nem alterado: só recebe o saldo inicial, se ainda não tiver um.',
      }}
      opcoes={
        <div className={css.opcoes}>
          {!podeSaldo && (
            <Aviso tipo="info">Seu perfil não pode lançar saldo inicial: só os cadastros serão importados. Peça a um administrador.</Aviso>
          )}
          {podeSaldo && (
            <Campo
              rotulo="Data do saldo (para linhas sem data)"
              type="date"
              value={dataPadrao}
              max={hoje}
              onChange={(e) => setDataPadrao(e.target.value)}
              erro={dataValida ? undefined : 'Use uma data até hoje'}
              dica={`Com ${formatarDataBR(ultimaSegunda)} (último fechamento) o valor entra como "saldo anterior" no extrato desta semana.`}
            />
          )}
        </div>
      }
      analisar={analisar}
      nomes={{
        item: 'Cliente',
        rotuloAtualizar: 'Lançar saldo',
        criar: ['cliente novo', 'clientes novos'],
        atualizar: ['saldo inicial a lançar em cliente já cadastrado', 'saldos iniciais a lançar em clientes já cadastrados'],
        igual: ['cliente já cadastrado sem mudança', 'clientes já cadastrados sem mudança'],
      }}
      extraPrevia={(p) => {
        const total = (p as PreviaClientes).totalSaldoCentavos;
        return total > 0 ? (
          <p className={css.dica}>
            Total de saldo inicial a lançar: <strong className="numero">{formatarDinheiro(total)}</strong>
          </p>
        ) : null;
      }}
      colunaExtra={{
        titulo: 'Saldo inicial',
        alinhar: 'direita',
        celula: (i) =>
          i.dados?.saldoCentavos && i.dados.dataSaldo ? (
            <span className={css.precos}>
              <strong className="numero">{formatarDinheiro(i.dados.saldoCentavos)}</strong>
              <span className="numero texto-suave">em {formatarDataBR(i.dados.dataSaldo)}</span>
            </span>
          ) : (
            <span className="texto-suave">—</span>
          ),
      }}
      enviar={enviar}
      destino={{ para: '/clientes', texto: 'Ver clientes' }}
    />
  );
}
