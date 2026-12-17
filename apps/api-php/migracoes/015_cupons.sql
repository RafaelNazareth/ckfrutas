-- Cupons de desconto do site (doc 32, item K; IF-03 versão simples). Criados pela ADMIN na retaguarda.
-- Uso contado pelos pedidos que não expiraram nem foram cancelados (sem contador para não dessincronizar).
-- Nada é apagado: desativar = ativo=0.

CREATE TABLE cupom (
  id CHAR(36) NOT NULL PRIMARY KEY,
  -- utf8mb4_bin: UNIQUE e REGEXP diferenciam maiúscula/minúscula, como no PostgreSQL.
  codigo VARCHAR(32) COLLATE utf8mb4_bin NOT NULL UNIQUE CHECK (codigo REGEXP '^[A-Z0-9]{3,20}$'),
  descricao TEXT,
  tipo VARCHAR(16) NOT NULL CHECK (tipo IN ('PERCENTUAL','VALOR')),
  -- PERCENTUAL: 1 a 90 (%). VALOR: centavos.
  valor BIGINT NOT NULL CHECK (valor > 0),
  pedido_minimo_centavos BIGINT NOT NULL DEFAULT 0 CHECK (pedido_minimo_centavos >= 0),
  valido_de DATE,
  valido_ate DATE,
  limite_usos INT CHECK (limite_usos IS NULL OR limite_usos > 0),
  ativo TINYINT(1) NOT NULL DEFAULT 1,
  criado_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  criado_por CHAR(36),
  CONSTRAINT cupom_percentual CHECK (tipo <> 'PERCENTUAL' OR valor <= 90),
  CONSTRAINT cupom_validade CHECK (valido_de IS NULL OR valido_ate IS NULL OR valido_de <= valido_ate),
  FOREIGN KEY (criado_por) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE pedido_online
  ADD COLUMN cupom_id CHAR(36),
  ADD COLUMN desconto_centavos BIGINT NOT NULL DEFAULT 0 CHECK (desconto_centavos >= 0);
-- No PostgreSQL esta migração removia o CHECK (total = subtotal + taxa) da 005 (pedido_online_check1);
-- aqui ele nunca foi criado (ver 005), então só se cria o novo.
ALTER TABLE pedido_online ADD CONSTRAINT pedido_online_total CHECK (total_centavos = subtotal_centavos - desconto_centavos + taxa_entrega_centavos);
-- Parcial no PostgreSQL (WHERE cupom_id IS NOT NULL); aqui índice normal (também serve à FK).
CREATE INDEX pedido_online_cupom ON pedido_online (cupom_id);
ALTER TABLE pedido_online ADD CONSTRAINT pedido_online_cupom_fk FOREIGN KEY (cupom_id) REFERENCES cupom(id);
