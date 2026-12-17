-- Movimentos de caixa do PDV (doc 24): abertura com fundo de troco, sangria, suprimento e fechamento com conferência.
-- PROVISÓRIO (doc 19 item 4): abrir o caixa não é obrigatório para vender; a diferença do fechamento não bloqueia.
-- Os ids são gerados no caixa (uuid): reenviar o mesmo pedido não duplica nada.
-- Nada é apagado: fechar = UPDATE da sessão (fechada_em, contado, esperado).

CREATE TABLE sessao_caixa (
  id CHAR(36) NOT NULL PRIMARY KEY,
  -- VARCHAR (não CHAR): o MariaDB recusa coluna gerada que leia coluna CHAR (depende do sql_mode PAD_CHAR_TO_FULL_LENGTH).
  dispositivo_id VARCHAR(36) NOT NULL,
  aberta_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  aberta_por CHAR(36) NOT NULL,
  fundo_centavos BIGINT NOT NULL CHECK (fundo_centavos >= 0),
  fechada_em DATETIME(3),
  fechada_por CHAR(36),
  contado_centavos BIGINT CHECK (contado_centavos >= 0),
  esperado_centavos BIGINT,
  observacao TEXT,
  -- Só uma sessão aberta por caixa. No PostgreSQL: UNIQUE INDEX (dispositivo_id) WHERE fechada_em IS NULL.
  -- Aqui: coluna gerada (= dispositivo_id enquanto aberta, NULL depois de fechada). Não inserir/atualizar esta coluna.
  dispositivo_aberto VARCHAR(36) GENERATED ALWAYS AS (IF(fechada_em IS NULL, dispositivo_id, NULL)) STORED,
  CONSTRAINT sessao_caixa_fechamento CHECK ((fechada_em IS NULL) = (fechada_por IS NULL)),
  CONSTRAINT sessao_caixa_conferencia CHECK (fechada_em IS NULL OR (contado_centavos IS NOT NULL AND esperado_centavos IS NOT NULL)),
  UNIQUE KEY sessao_caixa_uma_aberta (dispositivo_aberto),
  KEY sessao_caixa_dispositivo (dispositivo_id, aberta_em),
  FOREIGN KEY (dispositivo_id) REFERENCES dispositivo(id),
  FOREIGN KEY (aberta_por) REFERENCES usuario(id),
  FOREIGN KEY (fechada_por) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE movimento_caixa (
  id CHAR(36) NOT NULL PRIMARY KEY,
  sessao_id CHAR(36) NOT NULL,
  tipo VARCHAR(16) NOT NULL CHECK (tipo IN ('SANGRIA','SUPRIMENTO')),
  valor_centavos BIGINT NOT NULL CHECK (valor_centavos > 0),
  motivo TEXT,
  usuario_id CHAR(36) NOT NULL,
  criado_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY movimento_caixa_sessao (sessao_id, criado_em),
  FOREIGN KEY (sessao_id) REFERENCES sessao_caixa(id),
  FOREIGN KEY (usuario_id) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
