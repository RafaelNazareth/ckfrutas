-- Fase 2: devolução parcial no balcão (Q-015, PROVISÓRIO) e estoque mínimo por produto.
-- Nada é apagado: a devolução é um registro novo ligado à venda; o estoque volta por movimentação DEVOLUCAO,
-- o fiado por ESTORNO_DEBITO (estorna_id = débito da venda) e o dinheiro sai da gaveta do caixa aberto, se houver.

-- Estoque mínimo (milésimos; NULL = sem mínimo, não alerta). Editado só pela ADMIN (produto.editar).
ALTER TABLE produto ADD COLUMN estoque_minimo_milesimos bigint
  CHECK (estoque_minimo_milesimos IS NULL OR estoque_minimo_milesimos >= 0);

CREATE TABLE devolucao_venda (
  id uuid PRIMARY KEY,
  venda_id uuid NOT NULL REFERENCES venda(id),
  motivo text NOT NULL,
  -- Quanto voltou para o cliente (desconto da venda já rateado).
  valor_centavos bigint NOT NULL CHECK (valor_centavos >= 0),
  usuario_id uuid NOT NULL REFERENCES usuario(id),
  -- Gaveta de onde saiu o dinheiro (sessão aberta do caixa da venda no momento da devolução); NULL = nenhuma aberta.
  sessao_caixa_id uuid REFERENCES sessao_caixa(id),
  criada_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX devolucao_venda_venda ON devolucao_venda (venda_id);
CREATE INDEX devolucao_venda_criada_em ON devolucao_venda (criada_em);
CREATE INDEX devolucao_venda_sessao ON devolucao_venda (sessao_caixa_id) WHERE sessao_caixa_id IS NOT NULL;

CREATE TABLE item_devolucao (
  id uuid PRIMARY KEY,
  devolucao_id uuid NOT NULL REFERENCES devolucao_venda(id),
  item_venda_id uuid NOT NULL REFERENCES item_venda(id),
  produto_id uuid NOT NULL REFERENCES produto(id),
  quantidade_milesimos bigint NOT NULL CHECK (quantidade_milesimos > 0),
  -- Parte do subtotal do item (antes do desconto da venda): é o que sai do relatório por produto.
  valor_bruto_centavos bigint NOT NULL CHECK (valor_bruto_centavos >= 0)
);
CREATE INDEX item_devolucao_devolucao ON item_devolucao (devolucao_id);
CREATE INDEX item_devolucao_item ON item_devolucao (item_venda_id);

CREATE TABLE pagamento_devolucao (
  id uuid PRIMARY KEY,
  devolucao_id uuid NOT NULL REFERENCES devolucao_venda(id),
  pagamento_venda_id uuid NOT NULL REFERENCES pagamento_venda(id),
  forma text NOT NULL CHECK (forma IN ('DINHEIRO','PIX','CARTAO_DEBITO','CARTAO_CREDITO','FIADO')),
  valor_centavos bigint NOT NULL CHECK (valor_centavos > 0)
);
CREATE INDEX pagamento_devolucao_devolucao ON pagamento_devolucao (devolucao_id);
CREATE INDEX pagamento_devolucao_pagamento ON pagamento_devolucao (pagamento_venda_id);
