-- Só da versão PHP/MySQL (achado infra-01, 17/12/2026): guarda QUEM sincronizou a venda (o dono do token), além de
-- quem a venda diz que vendeu (venda.usuario_id, que vem do caixa). Sem isso um OPERADOR podia lançar venda em nome
-- da ADMIN sem deixar rastro. Nulo nas vendas anteriores a esta migração.
ALTER TABLE operacao_recebida ADD COLUMN sincronizado_por_usuario_id CHAR(36) NULL;
ALTER TABLE venda ADD COLUMN sincronizado_por_usuario_id CHAR(36) NULL;
