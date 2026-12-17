-- Bloco 3: venda do balcão (docs 10 §10.2 "Venda física", 11 sincronização).
-- O id da venda é gerado NO CAIXA (UUID) e é a chave de idempotência (operacao_recebida.id = venda.id).
-- Nada é apagado: cancelamento muda o status e gera movimentações/lançamentos compensatórios.

CREATE TABLE venda (
  id CHAR(36) NOT NULL PRIMARY KEY,
  canal VARCHAR(16) NOT NULL DEFAULT 'BALCAO' CHECK (canal IN ('BALCAO','ATACADO','ONLINE')),
  dispositivo_id CHAR(36) NOT NULL,
  sequencia BIGINT NOT NULL CHECK (sequencia > 0),
  usuario_id CHAR(36) NOT NULL,
  cliente_id CHAR(36),
  status VARCHAR(16) NOT NULL DEFAULT 'CONCLUIDA' CHECK (status IN ('CONCLUIDA','CANCELADA')),
  subtotal_centavos BIGINT NOT NULL CHECK (subtotal_centavos >= 0),
  desconto_centavos BIGINT NOT NULL DEFAULT 0 CHECK (desconto_centavos >= 0),
  total_centavos BIGINT NOT NULL CHECK (total_centavos >= 0),
  troco_centavos BIGINT NOT NULL DEFAULT 0 CHECK (troco_centavos >= 0),
  observacao TEXT,
  criada_em DATETIME(3) NOT NULL,
  recebida_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  cancelada_em DATETIME(3),
  cancelada_por CHAR(36),
  motivo_cancelamento TEXT,
  CONSTRAINT venda_total CHECK (total_centavos = subtotal_centavos - desconto_centavos),
  KEY venda_criada_em (criada_em),
  KEY venda_dispositivo (dispositivo_id, sequencia),
  FOREIGN KEY (dispositivo_id) REFERENCES dispositivo(id),
  FOREIGN KEY (usuario_id) REFERENCES usuario(id),
  FOREIGN KEY (cliente_id) REFERENCES cliente(id),
  FOREIGN KEY (cancelada_por) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE item_venda (
  id CHAR(36) NOT NULL PRIMARY KEY,
  venda_id CHAR(36) NOT NULL,
  ordem INT NOT NULL,
  produto_id CHAR(36) NOT NULL,
  nome_snapshot VARCHAR(191) NOT NULL,
  unidade_snapshot VARCHAR(16) NOT NULL,
  codigo_curto_snapshot INT,
  quantidade_milesimos BIGINT NOT NULL CHECK (quantidade_milesimos > 0),
  preco_unitario_centavos BIGINT NOT NULL CHECK (preco_unitario_centavos >= 0),
  preco_cadastro_centavos BIGINT,
  subtotal_centavos BIGINT NOT NULL CHECK (subtotal_centavos >= 0),
  codigo_lido VARCHAR(64),
  origem_peso VARCHAR(16) CHECK (origem_peso IN ('BALANCA','DIGITADO')),
  KEY item_venda_venda (venda_id),
  KEY item_venda_produto (produto_id),
  FOREIGN KEY (venda_id) REFERENCES venda(id),
  FOREIGN KEY (produto_id) REFERENCES produto(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pagamento_venda (
  id CHAR(36) NOT NULL PRIMARY KEY,
  venda_id CHAR(36) NOT NULL,
  ordem INT NOT NULL,
  forma VARCHAR(16) NOT NULL CHECK (forma IN ('DINHEIRO','PIX','CARTAO_DEBITO','CARTAO_CREDITO','FIADO')),
  valor_centavos BIGINT NOT NULL CHECK (valor_centavos > 0),
  recebido_centavos BIGINT,
  conta_recebimento TEXT,
  KEY pagamento_venda_venda (venda_id),
  FOREIGN KEY (venda_id) REFERENCES venda(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE lancamento_fiado ADD CONSTRAINT lancamento_fiado_venda_fk FOREIGN KEY (venda_id) REFERENCES venda(id);

ALTER TABLE dispositivo ADD COLUMN criado_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);

CREATE INDEX conflito_referencia ON conflito (referencia_id);
