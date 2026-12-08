import type { AmbienteFiscal, Crt, PedidoNota } from '@frutas/dominio';
import { EmissorTeste } from './teste.ts';

/**
 * Emissor de NFC-e TROCÁVEL (mesmo padrão do gateway de pagamento, `pagamento/gateway.ts`). Escolhido pela variável
 * FISCAL_EMISSOR (padrão: `teste`). Hoje só existe o de TESTE: nota simulada, "SEM VALOR FISCAL", nada vai à SEFAZ.
 *
 * Para plugar um provedor de verdade (Focus NFe, PlugNotas ou NFE.io — doc 31 §Provedor):
 *   1. copiar `provedorApi.ts` (esqueleto comentado) para `src/fiscal/<nome>.ts` e implementar os 3 métodos
 *      com o `fetch` do Node (token só do .env; nunca do banco);
 *   2. acrescentar o `case '<nome>'` em `emissorPorNome` abaixo;
 *   3. preencher a Configuração fiscal (ADMIN) até o checklist ficar todo verde e trocar o ambiente para
 *      HOMOLOGAÇÃO; só depois de testar com o contador, PRODUÇÃO.
 *
 * Segredos (ver docs/DEPLOY.md §Nota fiscal): FISCAL_CSC (código do CSC), FISCAL_CERTIFICADO_ARQUIVO/SENHA (A1, se o
 * provedor pedir o arquivo pelo servidor) ou FISCAL_CERTIFICADO_NO_PROVEDOR=sim (A1 enviado no painel do provedor),
 * e o token do provedor. Nada disso vai para o banco: lá fica só o identificador do CSC e o "configurado sim/não".
 */

export interface EmitenteNota {
  cnpj: string | null;
  inscricaoEstadual: string | null;
  razaoSocial: string | null;
  crt: Crt | null;
}

export interface ContextoEmissao {
  /** Id da nota no nosso banco: o provedor usa como chave de idempotência ("ref"). */
  referencia: string;
  ambiente: AmbienteFiscal;
  serie: number;
  numero: number;
  emitidaEm: Date;
  emitente: EmitenteNota;
  cscId: string | null;
}

export type ResultadoEmissao =
  | {
      status: 'AUTORIZADA' | 'CONTINGENCIA';
      chave: string;
      protocolo: string | null;
      xml: string | null;
      /** Conteúdo do QR Code do DANFE (URL da SEFAZ com os parâmetros; no teste, um texto de aviso). */
      qrCode: string;
      urlConsulta: string | null;
      autorizadaEm: Date | null;
      mensagem: string | null;
    }
  | { status: 'REJEITADA'; codigo: string | null; mensagem: string }
  /** O provedor recebeu mas ainda não respondeu (ou não deu para saber): consultar depois. */
  | { status: 'PENDENTE'; mensagem: string };

export type ResultadoCancelamento =
  | { ok: true; protocolo: string | null; xml: string | null }
  | { ok: false; mensagem: string };

export interface EmissorFiscal {
  /** Gravado em nota_fiscal.emissor. */
  readonly nome: string;
  /** true = nota simulada, sem valor fiscal (ambiente efetivo sempre TESTE). */
  readonly simulado: boolean;
  emitir(pedido: PedidoNota, ctx: ContextoEmissao): Promise<ResultadoEmissao>;
  /** Situação de uma emissão já tentada (null = o emissor não conhece essa referência). */
  consultar(referencia: string): Promise<ResultadoEmissao | null>;
  cancelar(dados: { referencia: string; chave: string; justificativa: string }): Promise<ResultadoCancelamento>;
}

export const EMISSORES_DISPONIVEIS = ['teste'] as const;

/** Escolhe o emissor pela variável FISCAL_EMISSOR (padrão: teste). Valor desconhecido = erro ao subir a API. */
export function emissorPorNome(nome: string | undefined): EmissorFiscal {
  const n = (nome ?? '').trim().toLowerCase() || 'teste';
  switch (n) {
    case 'teste':
      return new EmissorTeste();
    // case 'focusnfe': return new EmissorFocusNfe({ token: process.env.FISCAL_PROVEDOR_TOKEN!, ... });  ← ver provedorApi.ts
    default:
      throw new Error(`FISCAL_EMISSOR desconhecido: "${nome}". Valores aceitos: ${EMISSORES_DISPONIVEIS.join(', ')}.`);
  }
}

/** Segredos lidos do servidor (só "tem ou não tem": o valor nunca sai daqui nem vai para o banco). */
export function segredosFiscaisConfigurados(env: Record<string, string | undefined> = process.env) {
  return {
    cscConfigurado: !!env.FISCAL_CSC?.trim(),
    certificadoConfigurado: !!env.FISCAL_CERTIFICADO_ARQUIVO?.trim() || env.FISCAL_CERTIFICADO_NO_PROVEDOR === 'sim',
  };
}

declare module 'fastify' {
  interface FastifyInstance {
    /** Emissor de NFC-e (FISCAL_EMISSOR; padrão teste = nota simulada). */
    emissorFiscal: EmissorFiscal;
  }
}
