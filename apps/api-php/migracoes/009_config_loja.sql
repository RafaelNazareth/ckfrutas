-- Configuração da loja preenchida PELA CLIENTE na retaguarda (doc 32, itens A e B), em vez de fixa no código.
-- Uma linha só (id = 1). Campos vazios = o site não mostra aquele dado.
-- Pix pela chave: o site gera o QR com valor; a loja confirma o recebimento no painel (pedido_online.confirmado_por).

CREATE TABLE config_loja (
  id SMALLINT NOT NULL PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  nome VARCHAR(191) NOT NULL DEFAULT 'CK Frutas',
  descricao TEXT,
  whatsapp VARCHAR(32) CHECK (whatsapp IS NULL OR whatsapp REGEXP '^[0-9]{10,11}$'),
  endereco TEXT,
  cidade TEXT,
  horario TEXT,
  cnpj VARCHAR(32),
  politica_troca TEXT,
  pix_chave VARCHAR(191),
  pix_nome_recebedor VARCHAR(191),
  retirada_ativa TINYINT(1) NOT NULL DEFAULT 1,
  entrega_ativa TINYINT(1) NOT NULL DEFAULT 1,
  -- PROVISÓRIO (Q-040): enquanto não há cálculo por distância, a loja pode fixar uma taxa única. NULL = fórmula provisória.
  taxa_entrega_fixa_centavos BIGINT CHECK (taxa_entrega_fixa_centavos IS NULL OR taxa_entrega_fixa_centavos >= 0),
  pedido_minimo_centavos BIGINT NOT NULL DEFAULT 0 CHECK (pedido_minimo_centavos >= 0),
  entrega_observacao TEXT,
  atualizado_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  atualizado_por CHAR(36),
  FOREIGN KEY (atualizado_por) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT IGNORE INTO config_loja (id) VALUES (1);

-- Quem confirmou o pagamento manual (Pix pela chave) e quando.
ALTER TABLE pedido_online ADD COLUMN confirmado_por CHAR(36), ADD CONSTRAINT pedido_online_confirmado_por_fk FOREIGN KEY (confirmado_por) REFERENCES usuario(id);
