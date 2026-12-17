-- Fase 2: devolução parcial no balcão (Q-015, PROVISÓRIO) e estoque mínimo por produto.
-- Nada é apagado: a devolução é um registro novo ligado à venda; o estoque volta por movimentação DEVOLUCAO,
-- o fiado por ESTORNO_DEBITO (estorna_id = débito da venda) e o dinheiro sai da gaveta do caixa aberto, se houver.

-- Estoque mínimo (milésimos; NULL = sem mínimo, não alerta). Editado só pela ADMIN (produto.editar).
ALTER TABLE produto ADD COLUMN estoque_minimo_milesimos BIGINT
  CHECK (estoque_minimo_milesimos IS NULL OR estoque_minimo_milesimos >= 0);

CREATE TABLE devolucao_venda (
  id CHAR(36) NOT NULL PRIMARY KEY,
  venda_id CHAR(36) NOT NULL,
  motivo TEXT NOT NULL,
  -- Quanto voltou para o cliente (desconto da venda já rateado).
  valor_centavos BIGINT NOT NULL CHECK (valor_centavos >= 0),
  usuario_id CHAR(36) NOT NULL,
  -- Gaveta de onde saiu o dinheiro (sessão aberta do caixa da venda no momento da devolução); NULL = nenhuma aberta.
  sessao_caixa_id CHAR(36),
  criada_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY devolucao_venda_venda (venda_id),
  KEY devolucao_venda_criada_em (criada_em),
  -- Parcial no PostgreSQL (WHERE sessao_caixa_id IS NOT NULL); aqui índice normal.
  KEY devolucao_venda_sessao (sessao_caixa_id),
  FOREIGN KEY (venda_id) REFERENCES venda(id),
  FOREIGN KEY (usuario_id) REFERENCES usuario(id),
  FOREIGN KEY (sessao_caixa_id) REFERENCES sessao_caixa(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE item_devolucao (
  id CHAR(36) NOT NULL PRIMARY KEY,
  devolucao_id CHAR(36) NOT NULL,
  item_venda_id CHAR(36) NOT NULL,
  produto_id CHAR(36) NOT NULL,
  quantidade_milesimos BIGINT NOT NULL CHECK (quantidade_milesimos > 0),
  -- Parte do subtotal do item (antes do desconto da venda): é o que sai do relatório por produto.
  valor_bruto_centavos BIGINT NOT NULL CHECK (valor_bruto_centavos >= 0),
  KEY item_devolucao_devolucao (devolucao_id),
  KEY item_devolucao_item (item_venda_id),
  FOREIGN KEY (devolucao_id) REFERENCES devolucao_venda(id),
  FOREIGN KEY (item_venda_id) REFERENCES item_venda(id),
  FOREIGN KEY (produto_id) REFERENCES produto(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pagamento_devolucao (
  id CHAR(36) NOT NULL PRIMARY KEY,
  devolucao_id CHAR(36) NOT NULL,
  pagamento_venda_id CHAR(36) NOT NULL,
  forma VARCHAR(16) NOT NULL CHECK (forma IN ('DINHEIRO','PIX','CARTAO_DEBITO','CARTAO_CREDITO','FIADO')),
  valor_centavos BIGINT NOT NULL CHECK (valor_centavos > 0),
  KEY pagamento_devolucao_devolucao (devolucao_id),
  KEY pagamento_devolucao_pagamento (pagamento_venda_id),
  FOREIGN KEY (devolucao_id) REFERENCES devolucao_venda(id),
  FOREIGN KEY (pagamento_venda_id) REFERENCES pagamento_venda(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
