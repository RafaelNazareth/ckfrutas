import { normalizarChavePix, tipoChavePix, type TipoChavePix } from '@frutas/dominio';
import { iso, num, type Executor } from './banco.ts';

/**
 * Configuração da loja (migração 009; doc 32, itens A e B): preenchida pela cliente na retaguarda.
 * A chave Pix só sai da API dentro do QR da cobrança (e para a ADMIN na tela de configuração).
 */

export interface ConfigLoja {
  nome: string;
  descricao: string | null;
  whatsapp: string | null;
  endereco: string | null;
  cidade: string | null;
  horario: string | null;
  cnpj: string | null;
  politicaTroca: string | null;
  pixChave: string | null;
  pixTipoChave: TipoChavePix | null;
  pixNomeRecebedor: string | null;
  retiradaAtiva: boolean;
  entregaAtiva: boolean;
  taxaEntregaFixaCentavos: number | null;
  pedidoMinimoCentavos: number;
  entregaObservacao: string | null;
  atualizadoEm: string;
}

interface LinhaConfig {
  nome: string;
  descricao: string | null;
  whatsapp: string | null;
  endereco: string | null;
  cidade: string | null;
  horario: string | null;
  cnpj: string | null;
  politica_troca: string | null;
  pix_chave: string | null;
  pix_nome_recebedor: string | null;
  retirada_ativa: boolean;
  entrega_ativa: boolean;
  taxa_entrega_fixa_centavos: unknown;
  pedido_minimo_centavos: unknown;
  entrega_observacao: string | null;
  atualizado_em: unknown;
}

export async function lerConfigLoja(db: Executor): Promise<ConfigLoja> {
  const [l] = await db.query<LinhaConfig>('SELECT * FROM config_loja WHERE id = 1');
  if (!l) throw new Error('config_loja sem a linha 1 (migração 009 não aplicada?)');
  return {
    nome: l.nome,
    descricao: l.descricao,
    whatsapp: l.whatsapp,
    endereco: l.endereco,
    cidade: l.cidade,
    horario: l.horario,
    cnpj: l.cnpj,
    politicaTroca: l.politica_troca,
    pixChave: l.pix_chave,
    pixTipoChave: l.pix_chave ? tipoChavePix(l.pix_chave) : null,
    pixNomeRecebedor: l.pix_nome_recebedor,
    retiradaAtiva: l.retirada_ativa,
    entregaAtiva: l.entrega_ativa,
    taxaEntregaFixaCentavos: l.taxa_entrega_fixa_centavos === null ? null : num(l.taxa_entrega_fixa_centavos),
    pedidoMinimoCentavos: num(l.pedido_minimo_centavos),
    entregaObservacao: l.entrega_observacao,
    atualizadoEm: iso(l.atualizado_em),
  };
}

export type NovaConfigLoja = Omit<ConfigLoja, 'pixTipoChave' | 'atualizadoEm'>;

const vazioParaNull = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

export async function salvarConfigLoja(db: Executor, c: NovaConfigLoja, usuarioId: string): Promise<ConfigLoja> {
  const whatsapp = vazioParaNull(c.whatsapp)?.replace(/\D/g, '') ?? null;
  const chave = vazioParaNull(c.pixChave);
  await db.query(
    `UPDATE config_loja SET nome = $1, descricao = $2, whatsapp = $3, endereco = $4, cidade = $5, horario = $6, cnpj = $7,
            politica_troca = $8, pix_chave = $9, pix_nome_recebedor = $10, retirada_ativa = $11, entrega_ativa = $12,
            taxa_entrega_fixa_centavos = $13, pedido_minimo_centavos = $14, entrega_observacao = $15,
            atualizado_em = now(), atualizado_por = $16
      WHERE id = 1`,
    [
      c.nome.trim(),
      vazioParaNull(c.descricao),
      whatsapp,
      vazioParaNull(c.endereco),
      vazioParaNull(c.cidade),
      vazioParaNull(c.horario),
      vazioParaNull(c.cnpj),
      vazioParaNull(c.politicaTroca),
      chave ? normalizarChavePix(chave) : null,
      vazioParaNull(c.pixNomeRecebedor),
      c.retiradaAtiva,
      c.entregaAtiva,
      c.taxaEntregaFixaCentavos,
      c.pedidoMinimoCentavos,
      vazioParaNull(c.entregaObservacao),
      usuarioId,
    ],
  );
  return lerConfigLoja(db);
}

/** O que o SITE pode ver (lista branca): sem chave Pix, sem quem alterou. */
export function configPublica(c: ConfigLoja, pagamentos: readonly string[], prazoReservaMinutos: number) {
  return {
    nome: c.nome,
    descricao: c.descricao,
    whatsapp: c.whatsapp,
    endereco: c.endereco,
    horario: c.horario,
    cnpj: c.cnpj,
    politicaTroca: c.politicaTroca,
    pagamentos: [...pagamentos],
    /** Quanto tempo o pedido fica guardado esperando o pagamento (depende do gateway: pix-manual = 60). */
    prazoReservaMinutos,
    retiradaAtiva: c.retiradaAtiva,
    entregaAtiva: c.entregaAtiva,
    /** null = taxa calculada na hora (fórmula provisória, Q-040). */
    taxaEntregaCentavos: c.taxaEntregaFixaCentavos,
    pedidoMinimoCentavos: c.pedidoMinimoCentavos,
    entregaObservacao: c.entregaObservacao,
  };
}
export type ConfigLojaPublica = ReturnType<typeof configPublica>;
