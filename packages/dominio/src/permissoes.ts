import { ErroValorInvalido } from './dinheiro.ts';
/**
 * Perfis e permissões (RF-069, RN-USR-01; resposta da cliente em 05/11/2026, pergunta 10).
 * CONFIRMADO: só ADMIN (Ketlyn e Cleiton) cria/altera/exclui produtos e preços.
 * PROVISÓRIO (marcado com `pendente: true`): a matriz fina ainda depende da cliente (doc 16 §16.8).
 * Regra provisória: na dúvida, o OPERADOR NÃO pode ações que mexem em dinheiro já registrado.
 */

export const PERFIS = ['ADMIN', 'OPERADOR', 'CONSULTA'] as const;
export type Perfil = (typeof PERFIS)[number];

interface RegraAcao {
  perfis: readonly Perfil[];
  pendente: boolean;
  descricao: string;
}

export const ACOES = {
  'produto.editar': { perfis: ['ADMIN'], pendente: false, descricao: 'Criar, alterar e excluir produtos e preços' },
  'produto.marcar_esgotado': { perfis: ['ADMIN', 'OPERADOR'], pendente: true, descricao: 'Marcar produto como esgotado' },
  'usuario.gerenciar': { perfis: ['ADMIN'], pendente: false, descricao: 'Criar e desativar logins' },
  'venda.registrar': { perfis: ['ADMIN', 'OPERADOR'], pendente: false, descricao: 'Vender no caixa' },
  'venda.desconto': { perfis: ['ADMIN'], pendente: true, descricao: 'Dar desconto' },
  'venda.cancelar': { perfis: ['ADMIN'], pendente: true, descricao: 'Cancelar venda concluída' },
  'estoque.compra': { perfis: ['ADMIN', 'OPERADOR'], pendente: true, descricao: 'Lançar compra / entrada' },
  'estoque.perda_ajuste': { perfis: ['ADMIN'], pendente: true, descricao: 'Lançar perda ou ajuste' },
  'atacado.lancar_entrega': { perfis: ['ADMIN', 'OPERADOR'], pendente: true, descricao: 'Lançar entrega de atacado' },
  'fiado.receber_pagamento': { perfis: ['ADMIN', 'OPERADOR'], pendente: true, descricao: 'Receber pagamento de fiado' },
  'fiado.estornar': { perfis: ['ADMIN'], pendente: true, descricao: 'Estornar lançamento de fiado' },
  'fiado.saldo_inicial': { perfis: ['ADMIN'], pendente: false, descricao: 'Lançar saldo inicial de dívida' },
  'cliente.editar': { perfis: ['ADMIN', 'OPERADOR'], pendente: true, descricao: 'Cadastrar e alterar clientes' },
  'consulta.relatorios': { perfis: ['ADMIN', 'CONSULTA'], pendente: true, descricao: 'Ver relatórios de vendas e valores' },
  'consulta.fiado': { perfis: ['ADMIN', 'OPERADOR', 'CONSULTA'], pendente: true, descricao: 'Ver extratos e dívidas' },
  // PROVISÓRIO: Q-020 — operador vê as vendas do dia (conferência do caixa); confirmar na matriz (doc 16 §16.8).
  'consulta.vendas': { perfis: ['ADMIN', 'OPERADOR', 'CONSULTA'], pendente: true, descricao: 'Ver vendas do balcão e totais do dia' },
  'consulta.catalogo': { perfis: ['ADMIN', 'OPERADOR', 'CONSULTA'], pendente: false, descricao: 'Ver produtos e preços' },
  'pedido.gerenciar': { perfis: ['ADMIN', 'OPERADOR'], pendente: true, descricao: 'Gerenciar pedidos do site' },
  // PROVISÓRIO: doc 19 item 4 — quem abre o caixa e faz sangria/suprimento ainda não foi decidido pela cliente (doc 24).
  'caixa.movimentar': { perfis: ['ADMIN', 'OPERADOR'], pendente: true, descricao: 'Abrir o caixa, fazer sangria e suprimento' },
  // PROVISÓRIO: doc 19 item 4 — quem fecha o caixa e se a diferença bloqueia (doc 24).
  'caixa.fechar': { perfis: ['ADMIN', 'OPERADOR'], pendente: true, descricao: 'Fechar o caixa e conferir o dinheiro da gaveta' },
  // Doc 32 item A: dados da loja, chave Pix e regras de entrega preenchidos pela própria cliente.
  'loja.configurar': { perfis: ['ADMIN'], pendente: false, descricao: 'Alterar dados da loja, chave Pix e regras de entrega' },
  // PROVISÓRIO (doc 32 item K; IF-03): quem cria cupons de desconto do site.
  'cupom.gerenciar': { perfis: ['ADMIN'], pendente: true, descricao: 'Criar e desativar cupons de desconto do site' },
  // PROVISÓRIO (doc 32 item B; regra "na dúvida o operador não mexe em dinheiro"): quem confirma o Pix recebido.
  'pedido.confirmar_pagamento': { perfis: ['ADMIN'], pendente: true, descricao: 'Confirmar que o Pix do pedido do site caiu na conta' },
  // PROVISÓRIO (IF-25): quem lança despesas ainda não foi decidido; por ora só ADMIN. Ver com `consulta.relatorios`.
  'despesa.lancar': { perfis: ['ADMIN'], pendente: true, descricao: 'Lançar e estornar despesas da loja' },
  // PROVISÓRIO: Q-015 — devolução parcial no balcão (prazo, quem pode e como devolve o dinheiro ainda sem resposta).
  'venda.devolver': { perfis: ['ADMIN'], pendente: true, descricao: 'Devolver itens de venda concluída' },
  // PROVISÓRIO (doc 31): NFC-e ainda em modo de teste; matriz fina a confirmar com a cliente (doc 16 §16.8).
  // A configuração fiscal fica travada só na ADMIN (como os dados da loja): não aparece como ajustável na matriz.
  'fiscal.configurar': { perfis: ['ADMIN'], pendente: false, descricao: 'Configurar a emissão de nota fiscal (NFC-e)' },
  'fiscal.emitir': { perfis: ['ADMIN', 'OPERADOR'], pendente: true, descricao: 'Emitir NFC-e de uma venda' },
  'fiscal.consultar': { perfis: ['ADMIN', 'CONSULTA'], pendente: true, descricao: 'Ver notas fiscais e exportar para o contador' },
  'fiscal.cancelar': { perfis: ['ADMIN'], pendente: true, descricao: 'Cancelar NFC-e autorizada' },
} as const satisfies Record<string, RegraAcao>;

export type Acao = keyof typeof ACOES;

export function pode(perfil: Perfil, acao: Acao): boolean {
  return (ACOES[acao].perfis as readonly Perfil[]).includes(perfil);
}

export function ehPerfil(valor: string): valor is Perfil {
  return (PERFIS as readonly string[]).includes(valor);
}

// ---------------------------------------------------------------- ajustes da ADMIN (doc 32 item G)

/**
 * A ADMIN pode ligar/desligar, para OPERADOR e CONSULTA, as ações ainda PENDENTES da matriz (Q-020, doc 16 §16.8),
 * em vez de esperar a resposta. As ações confirmadas pela cliente (pendente: false) ficam travadas, e a ADMIN nunca
 * perde nada (evita ficar sem acesso). Os ajustes ficam no banco (migração 014) e valem na API e na tela.
 */
export type PerfilAjustavel = Exclude<Perfil, 'ADMIN'>;
export type AjustesPermissao = Partial<Record<PerfilAjustavel, Partial<Record<Acao, boolean>>>>;

export function ehAcao(valor: string): valor is Acao {
  return Object.prototype.hasOwnProperty.call(ACOES, valor);
}

export function acaoAjustavel(acao: Acao): boolean {
  return ACOES[acao].pendente;
}

export function podeComAjustes(ajustes: AjustesPermissao, perfil: Perfil, acao: Acao): boolean {
  if (perfil === 'ADMIN' || !acaoAjustavel(acao)) return pode(perfil, acao);
  return ajustes[perfil]?.[acao] ?? pode(perfil, acao);
}

export function acoesPermitidas(ajustes: AjustesPermissao, perfil: Perfil): Acao[] {
  return (Object.keys(ACOES) as Acao[]).filter((a) => podeComAjustes(ajustes, perfil, a));
}

export function validarAjustePermissao(perfil: string, acao: string): Acao {
  if (perfil !== 'OPERADOR' && perfil !== 'CONSULTA') {
    throw new ErroValorInvalido('só dá para ajustar as permissões de Operador e Consulta');
  }
  if (!ehAcao(acao)) throw new ErroValorInvalido('ação desconhecida');
  if (!acaoAjustavel(acao)) throw new ErroValorInvalido('esta permissão foi confirmada pela loja e não pode ser alterada aqui');
  return acao;
}
