import { Campo, Selecao } from '../../componentes/index.ts';
import type { DadosFiscais } from '@frutas/dominio';
import { OPCOES_ORIGEM, type FormFiscal } from './logica.ts';
import f from './Fiscal.module.css';

/** NCM, CFOP, CSOSN/CST e origem. `herdado` mostra, como dica, o valor que vem da categoria. */
export function CamposFiscais({
  form,
  aoMudar,
  herdado,
  erros = {},
}: {
  form: FormFiscal;
  aoMudar: (f: FormFiscal) => void;
  herdado?: DadosFiscais | null;
  erros?: Record<string, string>;
}) {
  const mudar = (k: keyof FormFiscal, v: string) => aoMudar({ ...form, [k]: v });
  const dicaHerdado = (v: string | number | null | undefined) =>
    herdado ? (v === null || v === undefined ? 'Categoria: sem código' : `Vazio = da categoria (${v})`) : undefined;
  return (
    <div className={f.gradeFiscal}>
      <Campo
        rotulo="NCM"
        inputMode="numeric"
        placeholder="0000.00.00"
        maxLength={10}
        value={form.ncm}
        erro={erros.ncm}
        dica={dicaHerdado(herdado?.ncm)}
        onChange={(e) => mudar('ncm', e.target.value)}
      />
      <Campo
        rotulo="CFOP"
        inputMode="numeric"
        placeholder="5xxx"
        maxLength={5}
        value={form.cfop}
        erro={erros.cfop}
        dica={dicaHerdado(herdado?.cfop)}
        onChange={(e) => mudar('cfop', e.target.value)}
      />
      <Campo
        rotulo="CSOSN / CST"
        inputMode="numeric"
        maxLength={3}
        value={form.situacaoTributaria}
        erro={erros.situacaoTributaria}
        dica={dicaHerdado(herdado?.situacaoTributaria) ?? 'Simples: CSOSN (3 dígitos)'}
        onChange={(e) => mudar('situacaoTributaria', e.target.value)}
      />
      <Selecao
        rotulo="Origem"
        vazio={herdado ? `Da categoria${herdado.origem === null ? '' : ` (${herdado.origem})`}` : 'Não informada'}
        opcoes={OPCOES_ORIGEM}
        value={form.origem}
        erro={erros.origem}
        onChange={(e) => mudar('origem', e.target.value)}
      />
    </div>
  );
}
