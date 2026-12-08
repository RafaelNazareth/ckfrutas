-- "Avise-me quando chegar" (IF-02, Fase 3). Regras em packages/dominio/src/aviseMe.ts; rotas em src/rotas/aviseMe.ts.
-- O cliente do site deixa nome e WhatsApp num produto esgotado; a loja avisa À MÃO (link wa.me) e marca como avisado.
-- LGPD: o número é usado só para este aviso (aceite obrigatório no site, gravado em aceite_em). Não guardamos IP.
-- Nada é apagado: avisado = avisado_em preenchido; desistir do aviso = descartado_em preenchido.

CREATE TABLE aviso_chegada (
  id uuid PRIMARY KEY,
  produto_id uuid NOT NULL REFERENCES produto(id),
  nome text NOT NULL CHECK (char_length(nome) BETWEEN 1 AND 60),
  -- Só dígitos, com DDD e sem o 55 (normalizarWhatsAppBr do domínio).
  whatsapp text NOT NULL CHECK (whatsapp ~ '^[1-9]{2}[0-9]{8,9}$'),
  aceite_em timestamptz NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now(),
  avisado_em timestamptz,
  avisado_por uuid REFERENCES usuario(id),
  descartado_em timestamptz,
  descartado_por uuid REFERENCES usuario(id)
);
-- Um pedido EM ABERTO por produto + telefone (repetir o pedido não duplica; depois de avisado pode pedir de novo).
CREATE UNIQUE INDEX aviso_chegada_aberto ON aviso_chegada (produto_id, whatsapp) WHERE avisado_em IS NULL AND descartado_em IS NULL;
CREATE INDEX aviso_chegada_criado ON aviso_chegada (criado_em DESC);
