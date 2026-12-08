-- Configuração da loja preenchida PELA CLIENTE na retaguarda (doc 32, itens A e B), em vez de fixa no código.
-- Uma linha só (id = 1). Campos vazios = o site não mostra aquele dado.
-- Pix pela chave: o site gera o QR com valor; a loja confirma o recebimento no painel (pedido_online.confirmado_por).

CREATE TABLE config_loja (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  nome text NOT NULL DEFAULT 'CK Frutas',
  descricao text,
  whatsapp text CHECK (whatsapp IS NULL OR whatsapp ~ '^[0-9]{10,11}$'),
  endereco text,
  cidade text,
  horario text,
  cnpj text,
  politica_troca text,
  pix_chave text,
  pix_nome_recebedor text,
  retirada_ativa boolean NOT NULL DEFAULT true,
  entrega_ativa boolean NOT NULL DEFAULT true,
  -- PROVISÓRIO (Q-040): enquanto não há cálculo por distância, a loja pode fixar uma taxa única. NULL = fórmula provisória.
  taxa_entrega_fixa_centavos bigint CHECK (taxa_entrega_fixa_centavos IS NULL OR taxa_entrega_fixa_centavos >= 0),
  pedido_minimo_centavos bigint NOT NULL DEFAULT 0 CHECK (pedido_minimo_centavos >= 0),
  entrega_observacao text,
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_por uuid REFERENCES usuario(id)
);
INSERT INTO config_loja (id) VALUES (1);

-- Quem confirmou o pagamento manual (Pix pela chave) e quando.
ALTER TABLE pedido_online ADD COLUMN confirmado_por uuid REFERENCES usuario(id);
