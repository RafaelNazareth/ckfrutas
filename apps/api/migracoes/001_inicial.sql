-- Núcleo do modelo de dados (docs/analise/10_MODELO_DE_DADOS_NUCLEO.md + §10.5)
-- Convenções: ids UUID gerados na aplicação/dispositivo; dinheiro em centavos (bigint);
-- quantidades em milésimos (bigint; 1 kg = 1000); datas timestamptz; nada é apagado (ativo=false / lançamentos compensatórios).

CREATE TABLE usuario (
  id uuid PRIMARY KEY,
  nome text NOT NULL,
  login text NOT NULL UNIQUE,
  hash_senha text NOT NULL,
  perfil text NOT NULL CHECK (perfil IN ('ADMIN','OPERADOR','CONSULTA')),
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessao (
  hash_token text PRIMARY KEY,
  usuario_id uuid NOT NULL REFERENCES usuario(id),
  criada_em timestamptz NOT NULL DEFAULT now(),
  expira_em timestamptz NOT NULL
);

CREATE TABLE categoria (
  id uuid PRIMARY KEY,
  nome text NOT NULL UNIQUE,
  ordem integer NOT NULL DEFAULT 0
);

CREATE TABLE produto (
  id uuid PRIMARY KEY,
  codigo_curto integer NOT NULL UNIQUE CHECK (codigo_curto BETWEEN 1 AND 99999),
  nome text NOT NULL,
  categoria_id uuid REFERENCES categoria(id),
  unidade text NOT NULL,
  preco_centavos bigint NOT NULL CHECK (preco_centavos >= 0),
  preco_atacado_centavos bigint CHECK (preco_atacado_centavos >= 0),
  ativo boolean NOT NULL DEFAULT true,
  vendido_online boolean NOT NULL DEFAULT false,
  esgotado_manual boolean NOT NULL DEFAULT false,
  margem_seguranca_milesimos bigint NOT NULL DEFAULT 0 CHECK (margem_seguranca_milesimos >= 0),
  descricao_site text,
  foto_url text,
  versao integer NOT NULL DEFAULT 1,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE codigo_barras (
  id uuid PRIMARY KEY,
  produto_id uuid NOT NULL REFERENCES produto(id),
  codigo text NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('EAN13','EAN8','INTERNO')),
  ativo boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX codigo_barras_ativo_unico ON codigo_barras (codigo) WHERE ativo;

CREATE TABLE cliente (
  id uuid PRIMARY KEY,
  nome text NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('VAREJO','ATACADO')),
  responsavel text,
  telefone text,
  documento text,
  endereco text,
  observacao text,
  ciclo_cobranca text NOT NULL DEFAULT 'SEMANAL' CHECK (ciclo_cobranca IN ('SEMANAL','A_VISTA')),
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE lancamento_fiado (
  id uuid PRIMARY KEY,
  cliente_id uuid NOT NULL REFERENCES cliente(id),
  tipo text NOT NULL CHECK (tipo IN ('SALDO_INICIAL','DEBITO','PAGAMENTO','ESTORNO_PAGAMENTO','ESTORNO_DEBITO')),
  valor_centavos bigint NOT NULL CHECK (valor_centavos > 0),
  descricao text,
  forma_pagamento text,
  venda_id uuid,
  estorna_id uuid REFERENCES lancamento_fiado(id),
  usuario_id uuid NOT NULL REFERENCES usuario(id),
  dispositivo_id uuid,
  operacao_id uuid,
  ocorrido_em timestamptz NOT NULL,
  recebido_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lancamento_fiado_cliente ON lancamento_fiado (cliente_id, ocorrido_em);

CREATE TABLE fornecedor (
  id uuid PRIMARY KEY,
  nome text NOT NULL,
  telefone text,
  ativo boolean NOT NULL DEFAULT true
);

CREATE TABLE compra (
  id uuid PRIMARY KEY,
  fornecedor_id uuid REFERENCES fornecedor(id),
  observacao text,
  total_centavos bigint,
  usuario_id uuid NOT NULL REFERENCES usuario(id),
  ocorrido_em timestamptz NOT NULL,
  recebido_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE movimentacao_estoque (
  id uuid PRIMARY KEY,
  produto_id uuid NOT NULL REFERENCES produto(id),
  tipo text NOT NULL CHECK (tipo IN ('ENTRADA','VENDA_BALCAO','VENDA_ATACADO','VENDA_ONLINE','CANCELAMENTO_VENDA','DEVOLUCAO','PERDA','AJUSTE')),
  delta_milesimos bigint NOT NULL CHECK (delta_milesimos <> 0),
  custo_unitario_centavos bigint,
  motivo text,
  origem_tipo text,
  origem_id uuid,
  usuario_id uuid REFERENCES usuario(id),
  dispositivo_id uuid,
  operacao_id uuid,
  ocorrido_em timestamptz NOT NULL,
  recebido_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX movimentacao_estoque_produto ON movimentacao_estoque (produto_id);

CREATE TABLE saldo_estoque (
  produto_id uuid PRIMARY KEY REFERENCES produto(id),
  quantidade_milesimos bigint NOT NULL DEFAULT 0,
  reservado_milesimos bigint NOT NULL DEFAULT 0,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE log_alteracao (
  id uuid PRIMARY KEY,
  entidade text NOT NULL,
  entidade_id uuid NOT NULL,
  campo text NOT NULL,
  valor_anterior text,
  valor_novo text,
  usuario_id uuid NOT NULL REFERENCES usuario(id),
  ocorrido_em timestamptz NOT NULL DEFAULT now()
);

-- Sincronização do caixa offline (docs/analise/11_ESPECIFICACAO_SINCRONIZACAO.md) — usado nas próximas etapas
CREATE TABLE dispositivo (
  id uuid PRIMARY KEY,
  nome text NOT NULL,
  ultimo_contato_em timestamptz,
  ultima_sequencia_recebida bigint NOT NULL DEFAULT 0
);

CREATE TABLE operacao_recebida (
  id uuid PRIMARY KEY,
  dispositivo_id uuid NOT NULL REFERENCES dispositivo(id),
  sequencia bigint NOT NULL,
  tipo text NOT NULL,
  versao_schema integer NOT NULL,
  ocorrido_em timestamptz NOT NULL,
  recebido_em timestamptz NOT NULL DEFAULT now(),
  resultado text NOT NULL CHECK (resultado IN ('APLICADA','REJEITADA')),
  motivo text,
  hash_payload text NOT NULL
);

CREATE TABLE conflito (
  id uuid PRIMARY KEY,
  tipo text NOT NULL,
  referencia_tipo text,
  referencia_id uuid,
  descricao text NOT NULL,
  status text NOT NULL DEFAULT 'ABERTO' CHECK (status IN ('ABERTO','RESOLVIDO','IGNORADO')),
  resolvido_por uuid REFERENCES usuario(id),
  resolvido_em timestamptz,
  criado_em timestamptz NOT NULL DEFAULT now()
);
