-- Custo/margem por produto (IF-24) e despesas simples (IF-25). PROVISÓRIO: Q-032 (custo) — ver dominio/margem.ts
-- e dominio/despesas.ts.

-- Custo médio ponderado: soma das ENTRADAS com custo de cada produto até a data final do relatório.
-- Parcial no PostgreSQL (WHERE tipo = 'ENTRADA' AND custo_unitario_centavos IS NOT NULL); aqui índice normal com tipo na frente.
CREATE INDEX movimentacao_estoque_entrada_custo ON movimentacao_estoque (produto_id, tipo, ocorrido_em);

-- Despesa da loja. Nunca é apagada: erro se corrige com um ESTORNO (mesmo valor, mesma data, estorna_id = original).
CREATE TABLE despesa (
  id CHAR(36) NOT NULL PRIMARY KEY,
  tipo VARCHAR(16) NOT NULL DEFAULT 'DESPESA' CHECK (tipo IN ('DESPESA','ESTORNO')),
  data DATE NOT NULL,
  descricao TEXT NOT NULL,
  categoria VARCHAR(191) NOT NULL,
  valor_centavos BIGINT NOT NULL CHECK (valor_centavos > 0),
  forma_pagamento VARCHAR(32),
  estorna_id CHAR(36),
  motivo TEXT,
  usuario_id CHAR(36) NOT NULL,
  criado_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT despesa_estorno CHECK ((tipo = 'ESTORNO') = (estorna_id IS NOT NULL)),
  KEY despesa_data (data),
  -- Uma despesa só pode ser estornada uma vez (estorno sempre do valor inteiro).
  -- Parcial no PostgreSQL (WHERE estorna_id IS NOT NULL); no MySQL NULLs não colidem no UNIQUE, então é equivalente.
  UNIQUE KEY despesa_estorno_unico (estorna_id),
  FOREIGN KEY (estorna_id) REFERENCES despesa(id),
  FOREIGN KEY (usuario_id) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
