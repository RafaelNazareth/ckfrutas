-- NFC-e (modelo 65, SEFAZ-SP), Fase 3 item H (doc 31). Funciona hoje em MODO DE TESTE (nota simulada, sem valor fiscal).
-- Segredos NÃO ficam aqui: o CSC e o certificado A1 são lidos do servidor (FISCAL_CSC, FISCAL_CERTIFICADO_*; ver DEPLOY).
-- Nada é apagado: nota cancelada muda o status (com justificativa); reemitir rejeitada reaproveita a mesma linha.

-- Configuração fiscal da loja (uma linha, id = 1). A linha é criada pela API na primeira leitura
-- (fica fora da migração para não colidir com a carga de dados da demonstração no navegador).
CREATE TABLE fiscal_configuracao (
  id integer PRIMARY KEY CHECK (id = 1),
  ambiente text NOT NULL DEFAULT 'TESTE' CHECK (ambiente IN ('TESTE','HOMOLOGACAO','PRODUCAO')),
  cnpj text,
  inscricao_estadual text,
  razao_social text,
  crt smallint CHECK (crt BETWEEN 1 AND 4),
  serie integer NOT NULL DEFAULT 1 CHECK (serie BETWEEN 1 AND 889),
  -- Numeração da homologação/produção (o ADMIN acerta ao trocar de ambiente) e, separada, a das notas de teste.
  proximo_numero bigint NOT NULL DEFAULT 1 CHECK (proximo_numero BETWEEN 1 AND 999999999),
  proximo_numero_teste bigint NOT NULL DEFAULT 1 CHECK (proximo_numero_teste BETWEEN 1 AND 999999999),
  -- Só o identificador do CSC (não é segredo). O código CSC fica em FISCAL_CSC no servidor.
  csc_id text,
  atualizada_em timestamptz NOT NULL DEFAULT now(),
  atualizada_por uuid REFERENCES usuario(id)
);

-- Dados fiscais por categoria e por produto (o produto sobrescreve a categoria campo a campo; null = herdar).
CREATE TABLE fiscal_categoria (
  categoria_id uuid PRIMARY KEY REFERENCES categoria(id),
  ncm text CHECK (ncm ~ '^[0-9]{8}$'),
  cfop text CHECK (cfop ~ '^5[0-9]{3}$'),
  situacao_tributaria text CHECK (situacao_tributaria ~ '^[0-9]{2,3}$'),
  origem smallint CHECK (origem BETWEEN 0 AND 8),
  atualizada_em timestamptz NOT NULL DEFAULT now(),
  atualizada_por uuid REFERENCES usuario(id)
);

CREATE TABLE fiscal_produto (
  produto_id uuid PRIMARY KEY REFERENCES produto(id),
  ncm text CHECK (ncm ~ '^[0-9]{8}$'),
  cfop text CHECK (cfop ~ '^5[0-9]{3}$'),
  situacao_tributaria text CHECK (situacao_tributaria ~ '^[0-9]{2,3}$'),
  origem smallint CHECK (origem BETWEEN 0 AND 8),
  atualizada_em timestamptz NOT NULL DEFAULT now(),
  atualizada_por uuid REFERENCES usuario(id)
);

-- Notas emitidas (uma linha por nota; a tentativa rejeitada é reaproveitada ao reemitir, com o mesmo número).
CREATE TABLE nota_fiscal (
  id uuid PRIMARY KEY,
  venda_id uuid NOT NULL REFERENCES venda(id),
  modelo text NOT NULL DEFAULT '65' CHECK (modelo = '65'),
  ambiente text NOT NULL CHECK (ambiente IN ('TESTE','HOMOLOGACAO','PRODUCAO')),
  emissor text NOT NULL,
  serie integer NOT NULL,
  numero bigint NOT NULL CHECK (numero BETWEEN 1 AND 999999999),
  status text NOT NULL CHECK (status IN ('PENDENTE','AUTORIZADA','REJEITADA','CANCELADA','CONTINGENCIA')),
  documento_consumidor text,
  total_centavos bigint NOT NULL CHECK (total_centavos > 0),
  -- O que foi mandado ao emissor (itens, pagamentos, consumidor): serve para o DANFE e para conferência.
  pedido jsonb NOT NULL,
  chave text,
  protocolo text,
  url_qrcode text,
  url_consulta text,
  xml text,
  codigo_retorno text,
  mensagem text,
  tentativas integer NOT NULL DEFAULT 0,
  criada_em timestamptz NOT NULL DEFAULT now(),
  criada_por uuid NOT NULL REFERENCES usuario(id),
  autorizada_em timestamptz,
  atualizada_em timestamptz NOT NULL DEFAULT now(),
  cancelada_em timestamptz,
  cancelada_por uuid REFERENCES usuario(id),
  justificativa_cancelamento text,
  protocolo_cancelamento text,
  xml_cancelamento text,
  CHECK (status <> 'CANCELADA' OR (cancelada_em IS NOT NULL AND cancelada_por IS NOT NULL AND char_length(justificativa_cancelamento) BETWEEN 15 AND 255)),
  CHECK (status NOT IN ('AUTORIZADA','CONTINGENCIA','CANCELADA') OR chave IS NOT NULL)
);
-- Número único por ambiente/série (teste, homologação e produção têm numeração própria).
CREATE UNIQUE INDEX nota_fiscal_numero ON nota_fiscal (ambiente, modelo, serie, numero);
-- No máximo uma nota "viva" por venda e ambiente (a cancelada sai da conta e permite emitir outra).
CREATE UNIQUE INDEX nota_fiscal_uma_por_venda ON nota_fiscal (venda_id, ambiente) WHERE status <> 'CANCELADA';
CREATE INDEX nota_fiscal_criada_em ON nota_fiscal (criada_em);
CREATE UNIQUE INDEX nota_fiscal_chave ON nota_fiscal (chave) WHERE chave IS NOT NULL;
