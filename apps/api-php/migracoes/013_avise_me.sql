-- "Avise-me quando chegar" (IF-02, Fase 3). Regras em packages/dominio/src/aviseMe.ts; rotas em src/rotas/aviseMe.ts.
-- O cliente do site deixa nome e WhatsApp num produto esgotado; a loja avisa À MÃO (link wa.me) e marca como avisado.
-- LGPD: o número é usado só para este aviso (aceite obrigatório no site, gravado em aceite_em). Não guardamos IP.
-- Nada é apagado: avisado = avisado_em preenchido; desistir do aviso = descartado_em preenchido.

CREATE TABLE aviso_chegada (
  id CHAR(36) NOT NULL PRIMARY KEY,
  -- VARCHAR (não CHAR): o MariaDB recusa coluna gerada que leia coluna CHAR (depende do sql_mode PAD_CHAR_TO_FULL_LENGTH).
  produto_id VARCHAR(36) NOT NULL,
  nome VARCHAR(191) NOT NULL CHECK (CHAR_LENGTH(nome) BETWEEN 1 AND 60),
  -- Só dígitos, com DDD e sem o 55 (normalizarWhatsAppBr do domínio).
  whatsapp VARCHAR(32) NOT NULL CHECK (whatsapp REGEXP '^[1-9]{2}[0-9]{8,9}$'),
  aceite_em DATETIME(3) NOT NULL,
  criado_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  avisado_em DATETIME(3),
  avisado_por CHAR(36),
  descartado_em DATETIME(3),
  descartado_por CHAR(36),
  -- Um pedido EM ABERTO por produto + telefone (repetir o pedido não duplica; depois de avisado pode pedir de novo).
  -- No PostgreSQL: UNIQUE INDEX (produto_id, whatsapp) WHERE avisado_em IS NULL AND descartado_em IS NULL.
  -- Aqui: coluna gerada (= produto_id enquanto em aberto, NULL depois). Não inserir/atualizar esta coluna.
  produto_aberto VARCHAR(36) GENERATED ALWAYS AS (IF(avisado_em IS NULL AND descartado_em IS NULL, produto_id, NULL)) STORED,
  UNIQUE KEY aviso_chegada_aberto (produto_aberto, whatsapp),
  KEY aviso_chegada_produto (produto_id),
  KEY aviso_chegada_criado (criado_em DESC),
  FOREIGN KEY (produto_id) REFERENCES produto(id),
  FOREIGN KEY (avisado_por) REFERENCES usuario(id),
  FOREIGN KEY (descartado_por) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
