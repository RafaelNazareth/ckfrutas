-- Bloco 3: venda do balcão (docs 10 §10.2 "Venda física", 11 sincronização).
-- O id da venda é gerado NO CAIXA (UUID) e é a chave de idempotência (operacao_recebida.id = venda.id).
-- Nada é apagado: cancelamento muda o status e gera movimentações/lançamentos compensatórios.

CREATE TABLE venda (
  id uuid PRIMARY KEY,
  canal text NOT NULL DEFAULT 'BALCAO' CHECK (canal IN ('BALCAO','ATACADO','ONLINE')),
  dispositivo_id uuid NOT NULL REFERENCES dispositivo(id),
  sequencia bigint NOT NULL CHECK (sequencia > 0),
  usuario_id uuid NOT NULL REFERENCES usuario(id),
  cliente_id uuid REFERENCES cliente(id),
  status text NOT NULL DEFAULT 'CONCLUIDA' CHECK (status IN ('CONCLUIDA','CANCELADA')),
  subtotal_centavos bigint NOT NULL CHECK (subtotal_centavos >= 0),
  desconto_centavos bigint NOT NULL DEFAULT 0 CHECK (desconto_centavos >= 0),
  total_centavos bigint NOT NULL CHECK (total_centavos >= 0),
  troco_centavos bigint NOT NULL DEFAULT 0 CHECK (troco_centavos >= 0),
  observacao text,
  criada_em timestamptz NOT NULL,
  recebida_em timestamptz NOT NULL DEFAULT now(),
  cancelada_em timestamptz,
  cancelada_por uuid REFERENCES usuario(id),
  motivo_cancelamento text,
  CHECK (total_centavos = subtotal_centavos - desconto_centavos)
);
CREATE INDEX venda_criada_em ON venda (criada_em);
CREATE INDEX venda_dispositivo ON venda (dispositivo_id, sequencia);

CREATE TABLE item_venda (
  id uuid PRIMARY KEY,
  venda_id uuid NOT NULL REFERENCES venda(id),
  ordem integer NOT NULL,
  produto_id uuid NOT NULL REFERENCES produto(id),
  nome_snapshot text NOT NULL,
  unidade_snapshot text NOT NULL,
  codigo_curto_snapshot integer,
  quantidade_milesimos bigint NOT NULL CHECK (quantidade_milesimos > 0),
  preco_unitario_centavos bigint NOT NULL CHECK (preco_unitario_centavos >= 0),
  preco_cadastro_centavos bigint,
  subtotal_centavos bigint NOT NULL CHECK (subtotal_centavos >= 0),
  codigo_lido text,
  origem_peso text CHECK (origem_peso IN ('BALANCA','DIGITADO'))
);
CREATE INDEX item_venda_venda ON item_venda (venda_id);
CREATE INDEX item_venda_produto ON item_venda (produto_id);

CREATE TABLE pagamento_venda (
  id uuid PRIMARY KEY,
  venda_id uuid NOT NULL REFERENCES venda(id),
  ordem integer NOT NULL,
  forma text NOT NULL CHECK (forma IN ('DINHEIRO','PIX','CARTAO_DEBITO','CARTAO_CREDITO','FIADO')),
  valor_centavos bigint NOT NULL CHECK (valor_centavos > 0),
  recebido_centavos bigint,
  conta_recebimento text
);
CREATE INDEX pagamento_venda_venda ON pagamento_venda (venda_id);

ALTER TABLE lancamento_fiado ADD CONSTRAINT lancamento_fiado_venda_fk FOREIGN KEY (venda_id) REFERENCES venda(id);

ALTER TABLE dispositivo ADD COLUMN criado_em timestamptz NOT NULL DEFAULT now();

CREATE INDEX conflito_referencia ON conflito (referencia_id);
