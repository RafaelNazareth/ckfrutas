-- Robustez da sincronização de vendas do caixa (doc 11 §11.4). "A venda offline é um fato":
-- nada que o caixa mandou some sem rastro no servidor.

-- Conteúdo original (como o caixa enviou) das vendas REJEITADAS, para conferência/correção manual.
ALTER TABLE operacao_recebida ADD COLUMN payload jsonb;

-- Conflitos que precisam guardar o que chegou (venda sem id válido, mesmo id com conteúdo diferente).
ALTER TABLE conflito ADD COLUMN payload jsonb;
ALTER TABLE conflito ADD COLUMN hash_payload text;
CREATE INDEX conflito_hash_payload ON conflito (hash_payload) WHERE hash_payload IS NOT NULL;
