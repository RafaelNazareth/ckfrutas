import { useEffect, useState, type FormEvent } from "react";
import { tipoChavePix } from "@frutas/dominio";
import { api, ErroApi, mensagemDeErro } from "../../api/cliente.ts";
import {
  AreaTexto,
  Aviso,
  Botao,
  CabecalhoPagina,
  Campo,
  CampoDinheiro,
  Carregando,
  Icone,
  Modal,
  useAvisos,
} from "../../componentes/index.ts";
import { useConsulta } from "../../ganchos/useConsulta.ts";
import {
  checklistLoja,
  NOME_TIPO_CHAVE,
  validarConfig,
  type ConfigLoja,
} from "./logica.ts";

/**
 * Rota /configuracoes — só ADMIN (`loja.configurar`). A cliente preenche sozinha os dados que aparecem no site,
 * a chave Pix que recebe os pedidos e as regras de entrega (doc 32, itens A e B).
 */
export function PaginaConfiguracoes() {
  const { dados, erro, carregando, recarregar } =
    useConsulta<ConfigLoja>("/api/config/loja");
  return (
    <>
      <CabecalhoPagina
        titulo="Dados da loja"
        subtitulo="O que aparece no site, a chave Pix que recebe os pedidos e as regras de entrega."
      />
      {carregando && !dados && (
        <Carregando texto="Buscando os dados da loja…" />
      )}
      {erro && (
        <Aviso
          tipo="erro"
          acao={
            <Botao variante="discreto" onClick={recarregar}>
              Tentar de novo
            </Botao>
          }
        >
          {erro}
        </Aviso>
      )}
      {dados && <FormConfig inicial={dados} aoSalvar={recarregar} />}
    </>
  );
}

function FormConfig({
  inicial,
  aoSalvar,
}: {
  inicial: ConfigLoja;
  aoSalvar: () => void;
}) {
  const avisos = useAvisos();
  const [c, setC] = useState<ConfigLoja>(inicial);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  useEffect(() => setC(inicial), [inicial]);

  const mudar = <K extends keyof ConfigLoja>(
    campo: K,
    valor: ConfigLoja[K],
  ) => {
    setC((a) => ({ ...a, [campo]: valor }));
    if (erros[campo]) setErros((e) => ({ ...e, [campo]: "" }));
  };
  const texto = (campo: keyof ConfigLoja) => ({
    value: (c[campo] as string | null) ?? "",
    onChange: (e: { target: { value: string } }) =>
      mudar(campo, e.target.value as never),
    erro: erros[campo] || undefined,
  });

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const v = validarConfig(c);
    setErros(v);
    if (Object.keys(v).length > 0) return;
    setSalvando(true);
    try {
      const {
        atualizadoEm: _a,
        pixTipoChave: _t,
        gateway: _g,
        pagamentos: _p,
        ...corpo
      } = c;
      await api("PUT", "/api/config/loja", corpo);
      avisos.sucesso("Dados da loja salvos. O site já mostra as mudanças.");
      aoSalvar();
    } catch (erro) {
      if (erro instanceof ErroApi) setErros(erro.porCampo());
      avisos.erro(mensagemDeErro(erro));
    } finally {
      setSalvando(false);
    }
  }

  const tipoChave = c.pixChave?.trim() ? tipoChavePix(c.pixChave) : null;
  const pendentes = checklistLoja(inicial).filter((i) => !i.feito);

  return (
    <form className="formulario" onSubmit={salvar} noValidate>
      {pendentes.length > 0 ? (
        <Aviso tipo="info">
          Falta preencher para o site ficar completo:{" "}
          {pendentes.map((i) => i.texto.toLowerCase()).join("; ")}.
        </Aviso>
      ) : (
        <Aviso tipo="sucesso">
          Tudo preenchido. O site mostra os dados da loja e recebe Pix.
        </Aviso>
      )}

      <section className="painel">
        <div className="painel__cabecalho">
          <h2 className="painel__titulo">Loja</h2>
        </div>
        <div className="painel__corpo formulario">
          <div className="formulario__linha">
            <Campo rotulo="Nome da loja" required {...texto("nome")} />
            <Campo
              rotulo="WhatsApp da loja"
              inputMode="tel"
              placeholder="(11) 98888-7777"
              {...texto("whatsapp")}
              dica="Os clientes do site falam com a loja por aqui."
            />
          </div>
          <Campo
            rotulo="Frase curta sobre a loja"
            {...texto("descricao")}
            placeholder="Distribuidora de frutas frescas"
          />
          <div className="formulario__linha">
            <Campo
              rotulo="Endereço"
              {...texto("endereco")}
              placeholder="Rua, número, bairro"
            />
            <Campo
              rotulo="Cidade"
              {...texto("cidade")}
              placeholder="São Paulo"
            />
          </div>
          <div className="formulario__linha">
            <Campo
              rotulo="Horário de funcionamento"
              {...texto("horario")}
              placeholder="Seg a sáb, 6h às 18h"
            />
            <Campo
              rotulo="CNPJ"
              {...texto("cnpj")}
              placeholder="00.000.000/0000-00"
            />
          </div>
          <AreaTexto
            rotulo="Política de troca (aparece no site)"
            rows={3}
            {...texto("politicaTroca")}
          />
        </div>
      </section>

      <section className="painel">
        <div className="painel__cabecalho">
          <h2 className="painel__titulo">Pix do site</h2>
        </div>
        <div className="painel__corpo formulario">
          <p className="texto-suave">
            O site mostra um QR Pix com o valor exato do pedido. Quando o
            dinheiro cair na conta, confirme em{" "}
            <strong>Pedidos do site → Confirmar recebimento</strong>. Depois que
            o banco for integrado, a confirmação fica automática.
          </p>
          <div className="formulario__linha">
            <Campo
              rotulo="Chave Pix da loja"
              {...texto("pixChave")}
              dica={
                tipoChave
                  ? `Tipo: ${NOME_TIPO_CHAVE[tipoChave]}`
                  : "CPF, CNPJ, telefone, e-mail ou chave aleatória"
              }
            />
            <Campo
              rotulo="Nome de quem recebe"
              {...texto("pixNomeRecebedor")}
              dica="Como aparece no app do banco. Se vazio, usa o nome da loja."
            />
          </div>
          {inicial.gateway === "simulado" && (
            <Aviso tipo="info">
              O servidor está em modo de demonstração: o site mostra um Pix que
              não paga. Para receber de verdade, o servidor precisa usar
              PAGAMENTO_GATEWAY=pix-manual (ver docs/DEPLOY.md).
            </Aviso>
          )}
        </div>
      </section>

      <section className="painel">
        <div className="painel__cabecalho">
          <h2 className="painel__titulo">Retirada e entrega (site)</h2>
        </div>
        <div className="painel__corpo formulario">
          <div className="formulario__linha">
            <label>
              <input
                type="checkbox"
                checked={c.retiradaAtiva}
                onChange={(e) => mudar("retiradaAtiva", e.target.checked)}
              />{" "}
              Retirada na loja
            </label>
            <label>
              <input
                type="checkbox"
                checked={c.entregaAtiva}
                onChange={(e) => mudar("entregaAtiva", e.target.checked)}
              />{" "}
              Entrega
            </label>
          </div>
          {erros.entregaAtiva && (
            <p className="campo__mensagem-erro" role="alert">
              {erros.entregaAtiva}
            </p>
          )}
          <div className="formulario__linha">
            <CampoDinheiro
              rotulo="Taxa de entrega"
              valor={c.taxaEntregaFixaCentavos}
              aoMudar={(v) => mudar("taxaEntregaFixaCentavos", v)}
              dica="Valor único por entrega. Vazio = cálculo provisório por distância."
            />
            <CampoDinheiro
              rotulo="Pedido mínimo do site"
              valor={c.pedidoMinimoCentavos}
              aoMudar={(v) => mudar("pedidoMinimoCentavos", v ?? 0)}
              dica="0 = sem mínimo."
            />
          </div>
          <Campo
            rotulo="Aviso sobre a entrega"
            {...texto("entregaObservacao")}
            placeholder="Entregamos de terça a sábado, até 10 km"
          />
        </div>
      </section>

      <div>
        <Botao type="submit" icone="certo" carregando={salvando}>
          Salvar
        </Botao>
      </div>
    </form>
  );
}

/** Troca da PRÓPRIA senha (qualquer perfil). Aberta pelo menu, no nome do usuário. */
export function ModalMinhaSenha({
  aberto,
  aoFechar,
}: {
  aberto: boolean;
  aoFechar: () => void;
}) {
  const avisos = useAvisos();
  const [atual, setAtual] = useState("");
  const [nova, setNova] = useState("");
  const [repetir, setRepetir] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  function fechar() {
    setAtual("");
    setNova("");
    setRepetir("");
    setErro(null);
    aoFechar();
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (nova.length < 8)
      return setErro("A nova senha precisa ter pelo menos 8 caracteres.");
    if (nova !== repetir)
      return setErro("As duas senhas novas não são iguais.");
    setSalvando(true);
    try {
      await api("POST", "/api/auth/senha", {
        senhaAtual: atual,
        novaSenha: nova,
      });
      avisos.sucesso(
        "Senha trocada. Nos outros aparelhos, entre de novo com a senha nova.",
      );
      fechar();
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal aberto={aberto} aoFechar={fechar} titulo="Trocar minha senha">
      <form className="formulario" onSubmit={salvar} noValidate>
        <Campo
          rotulo="Senha atual"
          type="password"
          autoComplete="current-password"
          value={atual}
          onChange={(e) => setAtual(e.target.value)}
        />
        <Campo
          rotulo="Nova senha"
          type="password"
          autoComplete="new-password"
          value={nova}
          onChange={(e) => setNova(e.target.value)}
          dica="Pelo menos 8 caracteres."
        />
        <Campo
          rotulo="Repita a nova senha"
          type="password"
          autoComplete="new-password"
          value={repetir}
          onChange={(e) => setRepetir(e.target.value)}
        />
        {erro && (
          <p className="campo__mensagem-erro" role="alert">
            <Icone nome="alerta" tamanho={16} /> {erro}
          </p>
        )}
        <div>
          <Botao type="submit" carregando={salvando}>
            Trocar senha
          </Botao>
        </div>
      </form>
    </Modal>
  );
}
