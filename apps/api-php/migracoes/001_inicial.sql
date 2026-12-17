-- Núcleo do modelo de dados (docs/analise/10_MODELO_DE_DADOS_NUCLEO.md + §10.5)
-- Convenções: ids UUID gerados na aplicação/dispositivo (CHAR(36), minúsculo); dinheiro em centavos (bigint);
-- quantidades em milésimos (bigint; 1 kg = 1000); datas DATETIME(3) em UTC; nada é apagado (ativo=0 / lançamentos compensatórios).
-- Tradução MySQL/MariaDB da migração PostgreSQL de mesmo nome (ver NOTAS.md).

CREATE TABLE usuario (
  id CHAR(36) NOT NULL PRIMARY KEY,
  nome VARCHAR(191) NOT NULL,
  -- utf8mb4_bin: igualdade exata como no PostgreSQL (maiúscula/minúscula e acento diferenciam).
  login VARCHAR(191) COLLATE utf8mb4_bin NOT NULL UNIQUE,
  hash_senha VARCHAR(255) NOT NULL,
  perfil VARCHAR(16) NOT NULL CHECK (perfil IN ('ADMIN','OPERADOR','CONSULTA')),
  ativo TINYINT(1) NOT NULL DEFAULT 1,
  criado_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE sessao (
  hash_token CHAR(64) NOT NULL PRIMARY KEY,
  usuario_id CHAR(36) NOT NULL,
  criada_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expira_em DATETIME(3) NOT NULL,
  FOREIGN KEY (usuario_id) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE categoria (
  id CHAR(36) NOT NULL PRIMARY KEY,
  nome VARCHAR(191) NOT NULL UNIQUE,
  ordem INT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE produto (
  id CHAR(36) NOT NULL PRIMARY KEY,
  codigo_curto INT NOT NULL UNIQUE CHECK (codigo_curto BETWEEN 1 AND 99999),
  nome VARCHAR(191) NOT NULL,
  categoria_id CHAR(36),
  unidade VARCHAR(16) NOT NULL,
  preco_centavos BIGINT NOT NULL CHECK (preco_centavos >= 0),
  preco_atacado_centavos BIGINT CHECK (preco_atacado_centavos >= 0),
  ativo TINYINT(1) NOT NULL DEFAULT 1,
  vendido_online TINYINT(1) NOT NULL DEFAULT 0,
  esgotado_manual TINYINT(1) NOT NULL DEFAULT 0,
  margem_seguranca_milesimos BIGINT NOT NULL DEFAULT 0 CHECK (margem_seguranca_milesimos >= 0),
  descricao_site TEXT,
  foto_url TEXT,
  versao INT NOT NULL DEFAULT 1,
  criado_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  atualizado_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (categoria_id) REFERENCES categoria(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE codigo_barras (
  id CHAR(36) NOT NULL PRIMARY KEY,
  produto_id CHAR(36) NOT NULL,
  codigo VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
  tipo VARCHAR(16) NOT NULL CHECK (tipo IN ('EAN13','EAN8','INTERNO')),
  ativo TINYINT(1) NOT NULL DEFAULT 1,
  -- No PostgreSQL: CREATE UNIQUE INDEX codigo_barras_ativo_unico ON codigo_barras (codigo) WHERE ativo.
  -- Aqui: coluna gerada (NULL quando inativo; NULLs não colidem no UNIQUE). Não inserir/atualizar esta coluna.
  codigo_ativo VARCHAR(64) COLLATE utf8mb4_bin GENERATED ALWAYS AS (IF(ativo, codigo, NULL)) STORED,
  UNIQUE KEY codigo_barras_ativo_unico (codigo_ativo),
  KEY codigo_barras_codigo (codigo),
  FOREIGN KEY (produto_id) REFERENCES produto(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE cliente (
  id CHAR(36) NOT NULL PRIMARY KEY,
  nome VARCHAR(191) NOT NULL,
  tipo VARCHAR(16) NOT NULL CHECK (tipo IN ('VAREJO','ATACADO')),
  responsavel TEXT,
  telefone TEXT,
  documento TEXT,
  endereco TEXT,
  observacao TEXT,
  ciclo_cobranca VARCHAR(16) NOT NULL DEFAULT 'SEMANAL' CHECK (ciclo_cobranca IN ('SEMANAL','A_VISTA')),
  ativo TINYINT(1) NOT NULL DEFAULT 1,
  criado_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE lancamento_fiado (
  id CHAR(36) NOT NULL PRIMARY KEY,
  cliente_id CHAR(36) NOT NULL,
  tipo VARCHAR(32) NOT NULL CHECK (tipo IN ('SALDO_INICIAL','DEBITO','PAGAMENTO','ESTORNO_PAGAMENTO','ESTORNO_DEBITO')),
  valor_centavos BIGINT NOT NULL CHECK (valor_centavos > 0),
  descricao TEXT,
  forma_pagamento VARCHAR(32),
  venda_id CHAR(36),
  estorna_id CHAR(36),
  usuario_id CHAR(36) NOT NULL,
  dispositivo_id CHAR(36),
  operacao_id CHAR(36),
  ocorrido_em DATETIME(3) NOT NULL,
  recebido_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY lancamento_fiado_cliente (cliente_id, ocorrido_em),
  FOREIGN KEY (cliente_id) REFERENCES cliente(id),
  FOREIGN KEY (estorna_id) REFERENCES lancamento_fiado(id),
  FOREIGN KEY (usuario_id) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE fornecedor (
  id CHAR(36) NOT NULL PRIMARY KEY,
  nome VARCHAR(191) NOT NULL,
  telefone TEXT,
  ativo TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE compra (
  id CHAR(36) NOT NULL PRIMARY KEY,
  fornecedor_id CHAR(36),
  observacao TEXT,
  total_centavos BIGINT,
  usuario_id CHAR(36) NOT NULL,
  ocorrido_em DATETIME(3) NOT NULL,
  recebido_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (fornecedor_id) REFERENCES fornecedor(id),
  FOREIGN KEY (usuario_id) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE movimentacao_estoque (
  id CHAR(36) NOT NULL PRIMARY KEY,
  produto_id CHAR(36) NOT NULL,
  tipo VARCHAR(32) NOT NULL CHECK (tipo IN ('ENTRADA','VENDA_BALCAO','VENDA_ATACADO','VENDA_ONLINE','CANCELAMENTO_VENDA','DEVOLUCAO','PERDA','AJUSTE')),
  delta_milesimos BIGINT NOT NULL CHECK (delta_milesimos <> 0),
  custo_unitario_centavos BIGINT,
  motivo TEXT,
  origem_tipo VARCHAR(32),
  origem_id CHAR(36),
  usuario_id CHAR(36),
  dispositivo_id CHAR(36),
  operacao_id CHAR(36),
  ocorrido_em DATETIME(3) NOT NULL,
  recebido_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY movimentacao_estoque_produto (produto_id),
  FOREIGN KEY (produto_id) REFERENCES produto(id),
  FOREIGN KEY (usuario_id) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE saldo_estoque (
  produto_id CHAR(36) NOT NULL PRIMARY KEY,
  quantidade_milesimos BIGINT NOT NULL DEFAULT 0,
  reservado_milesimos BIGINT NOT NULL DEFAULT 0,
  atualizado_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (produto_id) REFERENCES produto(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE log_alteracao (
  id CHAR(36) NOT NULL PRIMARY KEY,
  entidade VARCHAR(64) NOT NULL,
  entidade_id CHAR(36) NOT NULL,
  campo VARCHAR(64) NOT NULL,
  valor_anterior MEDIUMTEXT,
  valor_novo MEDIUMTEXT,
  usuario_id CHAR(36) NOT NULL,
  ocorrido_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (usuario_id) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Sincronização do caixa offline (docs/analise/11_ESPECIFICACAO_SINCRONIZACAO.md) — usado nas próximas etapas
CREATE TABLE dispositivo (
  id CHAR(36) NOT NULL PRIMARY KEY,
  nome VARCHAR(191) NOT NULL,
  ultimo_contato_em DATETIME(3),
  ultima_sequencia_recebida BIGINT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE operacao_recebida (
  id CHAR(36) NOT NULL PRIMARY KEY,
  dispositivo_id CHAR(36) NOT NULL,
  sequencia BIGINT NOT NULL,
  tipo VARCHAR(64) NOT NULL,
  versao_schema INT NOT NULL,
  ocorrido_em DATETIME(3) NOT NULL,
  recebido_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  resultado VARCHAR(16) NOT NULL CHECK (resultado IN ('APLICADA','REJEITADA')),
  motivo TEXT,
  hash_payload CHAR(64) NOT NULL,
  FOREIGN KEY (dispositivo_id) REFERENCES dispositivo(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE conflito (
  id CHAR(36) NOT NULL PRIMARY KEY,
  tipo VARCHAR(64) NOT NULL,
  referencia_tipo VARCHAR(64),
  referencia_id CHAR(36),
  descricao TEXT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'ABERTO' CHECK (status IN ('ABERTO','RESOLVIDO','IGNORADO')),
  resolvido_por CHAR(36),
  resolvido_em DATETIME(3),
  criado_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (resolvido_por) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
