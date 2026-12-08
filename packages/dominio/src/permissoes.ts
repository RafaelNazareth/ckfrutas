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
  // PROVISÓRIO (doc 31): NFC-e ainda em modo de teste; matriz fina a confirmar com a cliente (doc 16 §16.8).
  'fiscal.configurar': { perfis: ['ADMIN'], pendente: true, descricao: 'Configurar a emissão de nota fiscal (NFC-e)' },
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
