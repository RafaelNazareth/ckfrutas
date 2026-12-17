-- Robustez da sincronização de vendas do caixa (doc 11 §11.4). "A venda offline é um fato":
-- nada que o caixa mandou some sem rastro no servidor.

-- Conteúdo original (como o caixa enviou) das vendas REJEITADAS, para conferência/correção manual.
-- jsonb no PostgreSQL; aqui LONGTEXT com o JSON em texto (a aplicação faz json_encode/json_decode).
ALTER TABLE operacao_recebida ADD COLUMN payload LONGTEXT;

-- Conflitos que precisam guardar o que chegou (venda sem id válido, mesmo id com conteúdo diferente).
ALTER TABLE conflito ADD COLUMN payload LONGTEXT, ADD COLUMN hash_payload CHAR(64);
-- No PostgreSQL era índice parcial (WHERE hash_payload IS NOT NULL); aqui índice normal.
CREATE INDEX conflito_hash_payload ON conflito (hash_payload);
