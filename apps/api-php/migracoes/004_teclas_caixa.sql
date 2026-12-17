-- "Teclas rápidas" do caixa: produtos (frutas soltas, sem código de barras) que aparecem como botões
-- com ícone no caixa, agrupados pela categoria. Regra em packages/dominio/src/teclasCaixa.ts.
-- icone: um emoji curto; NULL = sem ícone (o caixa mostra as iniciais do nome).
ALTER TABLE produto
  ADD COLUMN botao_caixa TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN icone VARCHAR(16) CHECK (icone IS NULL OR CHAR_LENGTH(icone) BETWEEN 1 AND 8);
