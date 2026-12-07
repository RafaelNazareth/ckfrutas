import { useEffect, useId, useState, type InputHTMLAttributes } from 'react';
import { UNIDADES, type Unidade } from '@frutas/dominio';
import { milesimosParaTexto, textoParaMilesimos } from '../formatos.ts';
import { MolduraCampo } from './Campo.tsx';

type InputLivre = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'prefix'>;

export interface PropsCampoQuantidade extends InputLivre {
  rotulo: string;
  /** Unidade do produto (KG aceita gramas "1,350"; as outras só número inteiro). */
  unidade: Unidade;
  /** Quantidade em MILÉSIMOS (1 kg = 1000; 3 un = 3000). null = vazio. */
  valor: number | null;
  aoMudar: (milesimos: number | null) => void;
  erro?: string | null;
  dica?: string;
}

/**
 * Campo de quantidade: digita "1,350" (kg) ou "3" (un) e o formulário recebe milésimos.
 *   <CampoQuantidade rotulo="Quantidade" unidade={produto.unidade} valor={qtd} aoMudar={setQtd} />
 */
export function CampoQuantidade({ rotulo, unidade, valor, aoMudar, erro, dica, id, className, onBlur, ...resto }: PropsCampoQuantidade) {
  const gerado = useId();
  const idCampo = id ?? gerado;
  const u = UNIDADES[unidade];
  const [texto, setTexto] = useState(() => milesimosParaTexto(valor, unidade));
  const [invalido, setInvalido] = useState(false);

  useEffect(() => {
    if (textoParaMilesimos(texto, unidade) !== valor) {
      setTexto(milesimosParaTexto(valor, unidade));
      setInvalido(false);
    }
    // só reage ao valor/unidade externos
  }, [valor, unidade]);

  // Trocou para unidade inteira (UN, CX…) com valor quebrado (ex.: 1,350 kg → un): o valor não serve mais.
  useEffect(() => {
    if (valor !== null && !UNIDADES[unidade].fracionavel && valor % 1000 !== 0) aoMudar(null);
    // só quando a unidade muda
  }, [unidade]);

  const mensagem =
    erro ?? (invalido ? (u.fracionavel ? 'Quantidade inválida. Exemplo: 1,350' : `Use número inteiro de ${u.rotulo}`) : null);

  return (
    <MolduraCampo id={idCampo} rotulo={rotulo} erro={mensagem} dica={dica} sufixo={u.abreviacao} obrigatorio={resto.required}>
      <input
        {...resto}
        id={idCampo}
        type="text"
        inputMode={u.fracionavel ? 'decimal' : 'numeric'}
        autoComplete="off"
        placeholder={resto.placeholder ?? (u.fracionavel ? '0,000' : '0')}
        className={['campo__entrada', 'campo__entrada--numero', className].filter(Boolean).join(' ')}
        value={texto}
        aria-invalid={mensagem ? true : undefined}
        aria-describedby={mensagem ? `${idCampo}-erro` : dica ? `${idCampo}-dica` : undefined}
        onChange={(e) => {
          const t = e.target.value.replace(u.fracionavel ? /[^\d.,]/g : /\D/g, '');
          setTexto(t);
          const q = textoParaMilesimos(t, unidade);
          setInvalido(t.trim() !== '' && q === null);
          aoMudar(q);
        }}
        onBlur={(e) => {
          const q = textoParaMilesimos(texto, unidade);
          if (q !== null) setTexto(milesimosParaTexto(q, unidade));
          onBlur?.(e);
        }}
      />
    </MolduraCampo>
  );
}
