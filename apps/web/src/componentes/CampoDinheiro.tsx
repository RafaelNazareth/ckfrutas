import { useEffect, useId, useState, type InputHTMLAttributes } from 'react';
import { centavosParaTexto, textoParaCentavos } from '../formatos.ts';
import { MolduraCampo } from './Campo.tsx';

type InputLivre = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'prefix'>;

export interface PropsCampoDinheiro extends InputLivre {
  rotulo: string;
  /** Valor em CENTAVOS inteiros (null = vazio). */
  valor: number | null;
  /** Recebe centavos inteiros, ou null se vazio/inválido. */
  aoMudar: (centavos: number | null) => void;
  erro?: string | null;
  dica?: string;
}

/**
 * Campo de dinheiro: a pessoa digita em reais ("12,50", "12.50", "1.234,56") e o formulário recebe centavos.
 *   const [valor, setValor] = useState<number | null>(null);
 *   <CampoDinheiro rotulo="Valor da entrega" valor={valor} aoMudar={setValor} />
 */
export function CampoDinheiro({ rotulo, valor, aoMudar, erro, dica, id, className, onBlur, ...resto }: PropsCampoDinheiro) {
  const gerado = useId();
  const idCampo = id ?? gerado;
  const [texto, setTexto] = useState(() => centavosParaTexto(valor));
  const [invalido, setInvalido] = useState(false);

  // Valor mudou por fora (ex.: limpar formulário): atualiza o texto.
  useEffect(() => {
    if (textoParaCentavos(texto) !== valor) {
      setTexto(centavosParaTexto(valor));
      setInvalido(false);
    }
    // só reage ao valor externo
  }, [valor]);

  const mensagem = erro ?? (invalido ? 'Valor inválido. Exemplo: 12,50' : null);

  return (
    <MolduraCampo id={idCampo} rotulo={rotulo} erro={mensagem} dica={dica} prefixo="R$" obrigatorio={resto.required}>
      <input
        {...resto}
        id={idCampo}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder={resto.placeholder ?? '0,00'}
        className={['campo__entrada', 'campo__entrada--numero', className].filter(Boolean).join(' ')}
        value={texto}
        aria-invalid={mensagem ? true : undefined}
        aria-describedby={mensagem ? `${idCampo}-erro` : dica ? `${idCampo}-dica` : undefined}
        onChange={(e) => {
          const t = e.target.value.replace(/[^\d.,]/g, '');
          setTexto(t);
          const c = textoParaCentavos(t);
          setInvalido(t.trim() !== '' && c === null);
          aoMudar(c);
        }}
        onBlur={(e) => {
          const c = textoParaCentavos(texto);
          if (c !== null) setTexto(centavosParaTexto(c));
          onBlur?.(e);
        }}
      />
    </MolduraCampo>
  );
}
