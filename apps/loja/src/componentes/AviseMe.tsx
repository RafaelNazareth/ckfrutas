import { useState, type FormEvent } from 'react';
import { gravarAviseMe, lerAviseMe, lerMeusDados } from '../armazenamento.ts';
import { mascaraTelefone } from '../logica/pedido.ts';
import type { ProdutoLoja } from '../logica/tipos.ts';
import { servico } from '../servico.ts';

/**
 * Produto esgotado: "Avise-me quando chegar" (IF-02). Pede nome e WhatsApp com aceite curto (LGPD: o número é
 * usado só para este aviso). A loja avisa À MÃO pelo WhatsApp quando o produto voltar; nada é automático.
 */
export function AviseMe({ produto }: { produto: ProdutoLoja }) {
  const [feito, setFeito] = useState(() => lerAviseMe().includes(produto.id));
  const [aberto, setAberto] = useState(false);
  const [nome, setNome] = useState(() => lerMeusDados()?.nome ?? '');
  const [whatsapp, setWhatsapp] = useState(() => lerMeusDados()?.telefone ?? '');
  const [aceite, setAceite] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const digitos = whatsapp.replace(/\D/g, '');
    if (!nome.trim()) return setErro('Informe seu nome');
    if (digitos.length < 10 || digitos.length > 11) return setErro('Informe o WhatsApp com DDD, ex.: (11) 98888-7777');
    if (!aceite) return setErro('Marque que concorda em receber o aviso no WhatsApp');
    setEnviando(true);
    setErro(null);
    try {
      await servico.aviseMe({ produtoId: produto.id, nome: nome.trim(), whatsapp, aceite });
      gravarAviseMe([...lerAviseMe().filter((id) => id !== produto.id), produto.id]);
      setFeito(true);
    } catch (x) {
      const m = x instanceof Error ? x.message : '';
      setErro(m ? m.charAt(0).toUpperCase() + m.slice(1) : 'Não foi possível pedir o aviso. Tente de novo.');
    } finally {
      setEnviando(false);
    }
  }

  if (feito) {
    return (
      <p className="aviso aviso--ok" role="status">
        Combinado: a loja avisa você no WhatsApp quando {produto.nome} chegar.
      </p>
    );
  }

  if (!aberto) {
    return (
      <div className="avise-me">
        <p className="aviso">Esgotado no momento.</p>
        <button type="button" className="botao botao--largo" onClick={() => setAberto(true)}>
          Avise-me quando chegar
        </button>
      </div>
    );
  }

  return (
    <form className="avise-me avise-me--aberto" onSubmit={(e) => void enviar(e)} noValidate>
      <p className="avise-me__titulo">
        <strong>Avise-me quando chegar</strong>
        <span>A loja manda uma mensagem no seu WhatsApp quando {produto.nome} voltar.</span>
      </p>
      <div className="campos">
        <div className="campo">
          <label htmlFor="avise-nome">Nome</label>
          <input id="avise-nome" autoComplete="name" maxLength={60} value={nome} onChange={(e) => setNome(e.target.value)} />
        </div>
        <div className="campo">
          <label htmlFor="avise-whats">WhatsApp</label>
          <input
            id="avise-whats"
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            placeholder="(11) 98888-7777"
            value={whatsapp}
            onChange={(e) => setWhatsapp(mascaraTelefone(e.target.value))}
          />
        </div>
      </div>
      <label className="marcar">
        <input type="checkbox" checked={aceite} onChange={(e) => setAceite(e.target.checked)} />
        <span>Concordo que a CK Frutas use meu WhatsApp só para este aviso.</span>
      </label>
      {erro && (
        <p className="aviso aviso--erro" role="alert">
          {erro}
        </p>
      )}
      <button type="submit" className="botao botao--largo" disabled={enviando}>
        {enviando ? 'Enviando…' : 'Quero ser avisado'}
      </button>
    </form>
  );
}
