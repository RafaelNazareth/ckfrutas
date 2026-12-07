-- Movimentos de caixa do PDV (doc 24): abertura com fundo de troco, sangria, suprimento e fechamento com conferência.
-- PROVISÓRIO (doc 19 item 4): abrir o caixa não é obrigatório para vender; a diferença do fechamento não bloqueia.
-- Os ids são gerados no caixa (uuid): reenviar o mesmo pedido não duplica nada.
-- Nada é apagado: fechar = UPDATE da sessão (fechada_em, contado, esperado).

CREATE TABLE sessao_caixa (
  id uuid PRIMARY KEY,
  dispositivo_id uuid NOT NULL REFERENCES dispositivo(id),
  aberta_em timestamptz NOT NULL DEFAULT now(),
  aberta_por uuid NOT NULL REFERENCES usuario(id),
  fundo_centavos bigint NOT NULL CHECK (fundo_centavos >= 0),
  fechada_em timestamptz,
  fechada_por uuid REFERENCES usuario(id),
  contado_centavos bigint CHECK (contado_centavos >= 0),
  esperado_centavos bigint,
  observacao text,
  CHECK ((fechada_em IS NULL) = (fechada_por IS NULL)),
  CHECK (fechada_em IS NULL OR (contado_centavos IS NOT NULL AND esperado_centavos IS NOT NULL))
);
-- Só uma sessão aberta por caixa.
CREATE UNIQUE INDEX sessao_caixa_uma_aberta ON sessao_caixa (dispositivo_id) WHERE fechada_em IS NULL;
CREATE INDEX sessao_caixa_dispositivo ON sessao_caixa (dispositivo_id, aberta_em);

CREATE TABLE movimento_caixa (
  id uuid PRIMARY KEY,
  sessao_id uuid NOT NULL REFERENCES sessao_caixa(id),
  tipo text NOT NULL CHECK (tipo IN ('SANGRIA','SUPRIMENTO')),
  valor_centavos bigint NOT NULL CHECK (valor_centavos > 0),
  motivo text,
  usuario_id uuid NOT NULL REFERENCES usuario(id),
  criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX movimento_caixa_sessao ON movimento_caixa (sessao_id, criado_em);
