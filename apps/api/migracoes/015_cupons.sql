-- Cupons de desconto do site (doc 32, item K; IF-03 versão simples). Criados pela ADMIN na retaguarda.
-- Uso contado pelos pedidos que não expiraram nem foram cancelados (sem contador para não dessincronizar).
-- Nada é apagado: desativar = ativo=false.

CREATE TABLE cupom (
  id uuid PRIMARY KEY,
  codigo text NOT NULL UNIQUE CHECK (codigo ~ '^[A-Z0-9]{3,20}$'),
  descricao text,
  tipo text NOT NULL CHECK (tipo IN ('PERCENTUAL','VALOR')),
  -- PERCENTUAL: 1 a 90 (%). VALOR: centavos.
  valor bigint NOT NULL CHECK (valor > 0),
  pedido_minimo_centavos bigint NOT NULL DEFAULT 0 CHECK (pedido_minimo_centavos >= 0),
  valido_de date,
  valido_ate date,
  limite_usos integer CHECK (limite_usos IS NULL OR limite_usos > 0),
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  criado_por uuid REFERENCES usuario(id),
  CHECK (tipo <> 'PERCENTUAL' OR valor <= 90),
  CHECK (valido_de IS NULL OR valido_ate IS NULL OR valido_de <= valido_ate)
);

ALTER TABLE pedido_online ADD COLUMN cupom_id uuid REFERENCES cupom(id);
ALTER TABLE pedido_online ADD COLUMN desconto_centavos bigint NOT NULL DEFAULT 0 CHECK (desconto_centavos >= 0);
-- Era CHECK (total = subtotal + taxa), o segundo CHECK sem nome da tabela (migração 005).
ALTER TABLE pedido_online DROP CONSTRAINT pedido_online_check1;
ALTER TABLE pedido_online ADD CONSTRAINT pedido_online_total CHECK (total_centavos = subtotal_centavos - desconto_centavos + taxa_entrega_centavos);
CREATE INDEX pedido_online_cupom ON pedido_online (cupom_id) WHERE cupom_id IS NOT NULL;
