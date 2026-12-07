import { useState } from 'react';
import { api, ErroApi, mensagemDeErro } from '../../api/cliente.ts';
import { Botao, Campo, Modal, useAvisos } from '../../componentes/index.ts';

/** Janela "Nova categoria" (só ADMIN). POST /api/categorias → { id }. */
export function NovaCategoria({
  aberto,
  aoFechar,
  aoCriar,
}: {
  aberto: boolean;
  aoFechar: () => void;
  aoCriar: (id: string, nome: string) => void;
}) {
  const [nome, setNome] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const avisos = useAvisos();

  function fechar() {
    setNome('');
    setErro(null);
    aoFechar();
  }

  async function salvar() {
    const n = nome.trim();
    if (!n) return setErro('Informe o nome da categoria');
    setSalvando(true);
    try {
      const { id } = await api<{ id: string }>('POST', '/api/categorias', {
        nome: n,
      });
      avisos.sucesso(`Categoria "${n}" criada`);
      aoCriar(id, n);
      setNome('');
      setErro(null);
    } catch (x) {
      if (x instanceof ErroApi && x.status === 409) setErro('Já existe uma categoria com esse nome');
      else if (x instanceof ErroApi && x.status === 400) setErro('Use um nome de até 60 letras');
      else avisos.erro(mensagemDeErro(x));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal
      aberto={aberto}
      titulo="Nova categoria"
      aoFechar={fechar}
      rodape={
        <>
          <Botao variante="secundario" onClick={fechar}>
            Cancelar
          </Botao>
          <Botao carregando={salvando} onClick={() => void salvar()}>
            Criar categoria
          </Botao>
        </>
      }
    >
      <Campo
        rotulo="Nome"
        placeholder="Ex.: Cantinho de Minas"
        value={nome}
        maxLength={60}
        autoFocus
        erro={erro}
        onChange={(ev) => {
          setNome(ev.target.value);
          setErro(null);
        }}
        onKeyDown={(ev) => {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            void salvar();
          }
        }}
      />
    </Modal>
  );
}
