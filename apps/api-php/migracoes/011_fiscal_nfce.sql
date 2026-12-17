-- NFC-e (modelo 65, SEFAZ-SP), Fase 3 item H (doc 31). Funciona hoje em MODO DE TESTE (nota simulada, sem valor fiscal).
-- Segredos NÃO ficam aqui: o CSC e o certificado A1 são lidos do servidor (FISCAL_CSC, FISCAL_CERTIFICADO_*; ver DEPLOY).
-- Nada é apagado: nota cancelada muda o status (com justificativa); reemitir rejeitada reaproveita a mesma linha.

-- Configuração fiscal da loja (uma linha, id = 1). A linha é criada pela API na primeira leitura
-- (fica fora da migração para não colidir com a carga de dados da demonstração no navegador).
CREATE TABLE fiscal_configuracao (
  id INT NOT NULL PRIMARY KEY CHECK (id = 1),
  ambiente VARCHAR(16) NOT NULL DEFAULT 'TESTE' CHECK (ambiente IN ('TESTE','HOMOLOGACAO','PRODUCAO')),
  cnpj VARCHAR(32),
  inscricao_estadual VARCHAR(32),
  razao_social VARCHAR(191),
  crt SMALLINT CHECK (crt BETWEEN 1 AND 4),
  serie INT NOT NULL DEFAULT 1 CHECK (serie BETWEEN 1 AND 889),
  -- Numeração da homologação/produção (o ADMIN acerta ao trocar de ambiente) e, separada, a das notas de teste.
  proximo_numero BIGINT NOT NULL DEFAULT 1 CHECK (proximo_numero BETWEEN 1 AND 999999999),
  proximo_numero_teste BIGINT NOT NULL DEFAULT 1 CHECK (proximo_numero_teste BETWEEN 1 AND 999999999),
  -- Só o identificador do CSC (não é segredo). O código CSC fica em FISCAL_CSC no servidor.
  csc_id VARCHAR(64),
  atualizada_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  atualizada_por CHAR(36),
  FOREIGN KEY (atualizada_por) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Dados fiscais por categoria e por produto (o produto sobrescreve a categoria campo a campo; null = herdar).
CREATE TABLE fiscal_categoria (
  categoria_id CHAR(36) NOT NULL PRIMARY KEY,
  ncm VARCHAR(16) CHECK (ncm REGEXP '^[0-9]{8}$'),
  cfop VARCHAR(16) CHECK (cfop REGEXP '^5[0-9]{3}$'),
  situacao_tributaria VARCHAR(16) CHECK (situacao_tributaria REGEXP '^[0-9]{2,3}$'),
  origem SMALLINT CHECK (origem BETWEEN 0 AND 8),
  atualizada_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  atualizada_por CHAR(36),
  FOREIGN KEY (categoria_id) REFERENCES categoria(id),
  FOREIGN KEY (atualizada_por) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE fiscal_produto (
  produto_id CHAR(36) NOT NULL PRIMARY KEY,
  ncm VARCHAR(16) CHECK (ncm REGEXP '^[0-9]{8}$'),
  cfop VARCHAR(16) CHECK (cfop REGEXP '^5[0-9]{3}$'),
  situacao_tributaria VARCHAR(16) CHECK (situacao_tributaria REGEXP '^[0-9]{2,3}$'),
  origem SMALLINT CHECK (origem BETWEEN 0 AND 8),
  atualizada_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  atualizada_por CHAR(36),
  FOREIGN KEY (produto_id) REFERENCES produto(id),
  FOREIGN KEY (atualizada_por) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Notas emitidas (uma linha por nota; a tentativa rejeitada é reaproveitada ao reemitir, com o mesmo número).
CREATE TABLE nota_fiscal (
  id CHAR(36) NOT NULL PRIMARY KEY,
  -- VARCHAR (não CHAR): o MariaDB recusa coluna gerada que leia coluna CHAR (depende do sql_mode PAD_CHAR_TO_FULL_LENGTH).
  venda_id VARCHAR(36) NOT NULL,
  modelo VARCHAR(2) NOT NULL DEFAULT '65' CHECK (modelo = '65'),
  ambiente VARCHAR(16) NOT NULL CHECK (ambiente IN ('TESTE','HOMOLOGACAO','PRODUCAO')),
  emissor VARCHAR(64) NOT NULL,
  serie INT NOT NULL,
  numero BIGINT NOT NULL CHECK (numero BETWEEN 1 AND 999999999),
  status VARCHAR(16) NOT NULL CHECK (status IN ('PENDENTE','AUTORIZADA','REJEITADA','CANCELADA','CONTINGENCIA')),
  documento_consumidor VARCHAR(32),
  total_centavos BIGINT NOT NULL CHECK (total_centavos > 0),
  -- O que foi mandado ao emissor (itens, pagamentos, consumidor): serve para o DANFE e para conferência.
  -- jsonb no PostgreSQL; aqui JSON em texto.
  pedido LONGTEXT NOT NULL,
  chave VARCHAR(64),
  protocolo VARCHAR(64),
  url_qrcode TEXT,
  url_consulta TEXT,
  xml MEDIUMTEXT,
  codigo_retorno VARCHAR(16),
  mensagem TEXT,
  tentativas INT NOT NULL DEFAULT 0,
  criada_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  criada_por CHAR(36) NOT NULL,
  autorizada_em DATETIME(3),
  atualizada_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  cancelada_em DATETIME(3),
  cancelada_por CHAR(36),
  justificativa_cancelamento TEXT,
  protocolo_cancelamento VARCHAR(64),
  xml_cancelamento MEDIUMTEXT,
  -- No máximo uma nota "viva" por venda e ambiente (a cancelada sai da conta e permite emitir outra).
  -- No PostgreSQL: UNIQUE INDEX (venda_id, ambiente) WHERE status <> 'CANCELADA'.
  -- Aqui: coluna gerada (= venda_id se não cancelada, NULL se cancelada). Não inserir/atualizar esta coluna.
  venda_viva VARCHAR(36) GENERATED ALWAYS AS (IF(status <> 'CANCELADA', venda_id, NULL)) STORED,
  CONSTRAINT nota_fiscal_cancelamento CHECK (status <> 'CANCELADA' OR (cancelada_em IS NOT NULL AND cancelada_por IS NOT NULL AND CHAR_LENGTH(justificativa_cancelamento) BETWEEN 15 AND 255)),
  CONSTRAINT nota_fiscal_chave_obrigatoria CHECK (status NOT IN ('AUTORIZADA','CONTINGENCIA','CANCELADA') OR chave IS NOT NULL),
  -- Número único por ambiente/série (teste, homologação e produção têm numeração própria).
  UNIQUE KEY nota_fiscal_numero (ambiente, modelo, serie, numero),
  UNIQUE KEY nota_fiscal_uma_por_venda (venda_viva, ambiente),
  KEY nota_fiscal_venda (venda_id),
  KEY nota_fiscal_criada_em (criada_em),
  -- Parcial no PostgreSQL (WHERE chave IS NOT NULL); no MySQL NULLs não colidem no UNIQUE, então é equivalente.
  UNIQUE KEY nota_fiscal_chave (chave),
  FOREIGN KEY (venda_id) REFERENCES venda(id),
  FOREIGN KEY (criada_por) REFERENCES usuario(id),
  FOREIGN KEY (cancelada_por) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
