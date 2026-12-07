-- "Teclas rápidas" do caixa: produtos (frutas soltas, sem código de barras) que aparecem como botões
-- com ícone no caixa, agrupados pela categoria. Regra em packages/dominio/src/teclasCaixa.ts.
-- icone: um emoji curto; NULL = sem ícone (o caixa mostra as iniciais do nome).
ALTER TABLE produto ADD COLUMN botao_caixa boolean NOT NULL DEFAULT false;
ALTER TABLE produto ADD COLUMN icone text CHECK (icone IS NULL OR char_length(icone) BETWEEN 1 AND 8);
