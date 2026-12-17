-- Relatórios (bloco 6; doc 22): consultas por período no fuso da loja.
-- venda(criada_em) e pedido_online(pago_em) já têm índice (002 e 005). Faltava o fiado:
-- entregas do atacado e recebimentos por data, e a busca dos estornos de cada lançamento.
CREATE INDEX lancamento_fiado_ocorrido ON lancamento_fiado (tipo, ocorrido_em);
-- Parcial no PostgreSQL (WHERE estorna_id IS NOT NULL). No MySQL a FK de estorna_id (001) já criou um
-- índice nessa coluna; este nome explícito fica para manter a lista de índices igual.
CREATE INDEX lancamento_fiado_estorna ON lancamento_fiado (estorna_id);
