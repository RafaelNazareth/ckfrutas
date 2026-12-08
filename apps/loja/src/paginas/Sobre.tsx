import { useEffect, useState } from "react";
import { LOJA, opcoesDoSite, textoPagamento } from "../loja.ts";
import { MODO_DEMONSTRACAO } from "../servico.ts";

interface Credito {
  nome: string;
  autor: string;
  licenca: string;
  fonte: string;
}

/**
 * Como funciona + privacidade + créditos das fotos de demonstração (licenças CC BY/BY-SA exigem o crédito).
 * Política de troca, CNPJ e contato dependem da loja (doc 20 §3.9, item 10): só aparecem quando informados.
 */
export function PaginaSobre() {
  const [creditos, setCreditos] = useState<Credito[]>([]);
  useEffect(() => {
    fetch("./dados/creditos-fotos.json")
      .then((r) => (r.ok ? (r.json() as Promise<Credito[]>) : []))
      .then(setCreditos, () => setCreditos([]));
  }, []);

  return (
    <article className="pagina-estreita texto-longo">
      <h1>Como funciona</h1>
      <ol className="passos">
        <li>
          <strong>Escolha os produtos.</strong> Itens por quilo vão de meio em
          meio quilo; os demais, por unidade, bandeja ou dúzia.
        </li>
        <li>
          <strong>Diga como quer receber.</strong> Retire na loja sem taxa ou
          receba no seu endereço.
        </li>
        <li>
          <strong>Pague com {textoPagamento()}.</strong> Os produtos ficam
          guardados por {LOJA.prazoReservaMinutos} minutos esperando o
          pagamento.
        </li>
        <li>
          <strong>A loja separa e avisa.</strong> A equipe escolhe, pesa e manda
          mensagem no seu WhatsApp quando estiver pronto ou a caminho.
        </li>
      </ol>

      <h2>Produtos por quilo</h2>
      <p>
        O valor no carrinho é uma estimativa. Na separação a loja pesa cada item
        e acerta a diferença com você, para mais ou para menos.
      </p>

      <h2>Produto esgotado</h2>
      <p>
        A vitrine mostra o estoque da loja em tempo real. Quando algo acaba,
        aparece como “Esgotado no momento” e não entra no carrinho.
      </p>

      <h2>Privacidade</h2>
      <p>
        Usamos seu nome, WhatsApp e endereço só para separar, entregar e avisar
        sobre o seu pedido.
        {opcoesDoSite().cartao &&
          " Os dados do cartão são digitados na página segura do banco e nunca passam pela loja."}
      </p>

      {LOJA.politicaTroca && (
        <>
          <h2>Trocas</h2>
          <p style={{ whiteSpace: "pre-line" }}>{LOJA.politicaTroca}</p>
        </>
      )}

      {(LOJA.endereco || LOJA.horario || LOJA.cnpj) && (
        <>
          <h2>Contato</h2>
          <ul>
            {LOJA.endereco && <li>{LOJA.endereco}</li>}
            {LOJA.horario && <li>{LOJA.horario}</li>}
            {LOJA.cnpj && <li>CNPJ {LOJA.cnpj}</li>}
          </ul>
        </>
      )}

      {MODO_DEMONSTRACAO && !LOJA.politicaTroca && (
        <>
          <h2>Trocas e contato</h2>
          <p className="a-definir">
            Política de troca, endereço, horários, CNPJ e WhatsApp da loja
            entram aqui quando a {LOJA.nome} informar.
          </p>
        </>
      )}

      {creditos.length > 0 && (
        <details className="creditos">
          <summary>Créditos das fotos de demonstração</summary>
          <p>
            As fotos abaixo são de bancos de imagem com licença livre. A loja
            pode trocar cada uma pela própria foto no cadastro do produto.
          </p>
          <ul>
            {creditos.map((c) => (
              <li key={c.nome}>
                {c.nome}: foto de {c.autor},{" "}
                <a href={c.fonte} target="_blank" rel="noreferrer">
                  {c.licenca}
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}

      <p>
        <a className="botao" href="#/">
          Ver produtos
        </a>
      </p>
    </article>
  );
}
