import { useState, type FormEvent } from 'react';
import { cicloSemanal, somarDias } from '@frutas/dominio';
import { api, ErroApi, mensagemDeErro } from '../../api/cliente.ts';
import { Botao, Campo, CampoDinheiro, Modal, useAvisos } from '../../componentes/index.ts';
import { formatarData, hojeNaLoja } from '../../formatos.ts';
import { meioDiaDaLoja } from '../fiado/logica.ts';

/**
 * Saldo inicial (implantação: passar a dívida do caderno para o sistema). Só ADMIN (fiado.saldo_inicial).
 * Data padrão: a segunda-feira do último fechamento, para o valor entrar como "saldo anterior" desta semana.
 */
export function ModalSaldoInicial({ clienteId, aoFechar, aoSalvar }: { clienteId: string; aoFechar: () => void; aoSalvar: () => void }) {
  const avisos = useAvisos();
  const hoje = hojeNaLoja();
  const ultimaSegunda = somarDias(cicloSemanal(hoje).inicio, -1);
  const [valor, setValor] = useState<number | null>(null);
  const [data, setData] = useState(ultimaSegunda);
  const [descricao, setDescricao] = useState('Saldo do caderno');
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);

  async function salvar(e?: FormEvent) {
    e?.preventDefault();
    const novos: Record<string, string> = {};
    if (valor === null || valor <= 0) novos.valorCentavos = 'Informe quanto o cliente devia no caderno';
    if (!data) novos.ocorridoEm = 'Informe a data';
    else if (data > hoje) novos.ocorridoEm = 'A data não pode ser no futuro';
    setErros(novos);
    if (Object.keys(novos).length || valor === null) return;
    setSalvando(true);
    try {
      await api('POST', `/api/clientes/${clienteId}/lancamentos`, {
        tipo: 'SALDO_INICIAL',
        valorCentavos: valor,
        descricao: descricao.trim() || undefined,
        ocorridoEm: data === hoje ? undefined : (meioDiaDaLoja(data) ?? undefined),
      });
      avisos.sucesso('Saldo inicial lançado');
      aoSalvar();
    } catch (x) {
      if (x instanceof ErroApi) setErros(x.porCampo());
      avisos.erro(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal
      aberto
      titulo="Lançar saldo inicial"
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="discreto" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao carregando={salvando} onClick={() => void salvar()}>
            Lançar saldo inicial
          </Botao>
        </>
      }
    >
      <form className="formulario" onSubmit={salvar} noValidate>
        <p className="texto-suave">Use na implantação, para passar o que o cliente já devia no caderno.</p>
        <CampoDinheiro rotulo="Quanto devia" valor={valor} aoMudar={setValor} erro={erros.valorCentavos} required autoFocus />
        <Campo
          rotulo="Data do caderno"
          type="date"
          value={data}
          max={hoje}
          onChange={(e) => setData(e.target.value)}
          erro={erros.ocorridoEm}
          dica={`Com ${formatarData(ultimaSegunda)} (último fechamento) o valor entra como "saldo anterior" no extrato desta semana.`}
        />
        <Campo rotulo="Descrição" value={descricao} onChange={(e) => setDescricao(e.target.value)} erro={erros.descricao} maxLength={500} />
      </form>
    </Modal>
  );
}
