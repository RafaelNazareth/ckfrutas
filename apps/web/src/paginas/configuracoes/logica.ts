import { tipoChavePix, type TipoChavePix } from '@frutas/dominio';

/** Configuração da loja como a API devolve (GET/PUT /api/config/loja; doc 32 item A). */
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
  /** Gateway em uso no servidor (pix-manual, simulado ou o banco integrado). */
  gateway: string;
  pagamentos: string[];
}

export const NOME_TIPO_CHAVE: Record<TipoChavePix, string> = {
  CPF: 'CPF',
  CNPJ: 'CNPJ',
  TELEFONE: 'Telefone',
  EMAIL: 'E-mail',
  ALEATORIA: 'Chave aleatória',
};

const digitosWhats = (v: string) => v.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');

/** Erros por campo (vazio = pode salvar). A API valida de novo. */
export function validarConfig(c: ConfigLoja): Record<string, string> {
  const e: Record<string, string> = {};
  if (!c.nome.trim()) e.nome = 'Informe o nome da loja.';
  if (c.whatsapp?.trim() && !/^\d{10,11}$/.test(digitosWhats(c.whatsapp))) e.whatsapp = 'Informe DDD + número. Ex.: (11) 98888-7777';
  if (c.pixChave?.trim() && tipoChavePix(c.pixChave) === null) {
    e.pixChave = 'Chave inválida. Use CPF, CNPJ, telefone, e-mail ou a chave aleatória do banco.';
  }
  if (!c.retiradaAtiva && !c.entregaAtiva) e.entregaAtiva = 'Deixe pelo menos retirada ou entrega ligada.';
  return e;
}

export interface ItemChecklist {
  id: string;
  texto: string;
  feito: boolean;
}

/** O que falta para o site vender e passar na análise dos bancos (doc 16 §16.14). */
export function checklistLoja(c: ConfigLoja): ItemChecklist[] {
  return [
    { id: 'pix', texto: 'Chave Pix para receber os pedidos do site', feito: !!c.pixChave },
    { id: 'whatsapp', texto: 'WhatsApp da loja', feito: !!c.whatsapp },
    { id: 'endereco', texto: 'Endereço (retirada e rodapé do site)', feito: !!c.endereco },
    { id: 'horario', texto: 'Horário de funcionamento', feito: !!c.horario },
    { id: 'cnpj', texto: 'CNPJ (os bancos exigem no site)', feito: !!c.cnpj },
  ];
}
