-- Custo/margem por produto (IF-24) e despesas simples (IF-25). PROVISÓRIO: Q-032 (custo) — ver dominio/margem.ts
-- e dominio/despesas.ts.

-- Custo médio ponderado: soma das ENTRADAS com custo de cada produto até a data final do relatório.
CREATE INDEX movimentacao_estoque_entrada_custo ON movimentacao_estoque (produto_id, ocorrido_em)
  WHERE tipo = 'ENTRADA' AND custo_unitario_centavos IS NOT NULL;

-- Despesa da loja. Nunca é apagada: erro se corrige com um ESTORNO (mesmo valor, mesma data, estorna_id = original).
CREATE TABLE despesa (
  id uuid PRIMARY KEY,
  tipo text NOT NULL DEFAULT 'DESPESA' CHECK (tipo IN ('DESPESA','ESTORNO')),
  data date NOT NULL,
  descricao text NOT NULL,
  categoria text NOT NULL,
  valor_centavos bigint NOT NULL CHECK (valor_centavos > 0),
  forma_pagamento text,
  estorna_id uuid REFERENCES despesa(id),
  motivo text,
  usuario_id uuid NOT NULL REFERENCES usuario(id),
  criado_em timestamptz NOT NULL DEFAULT now(),
  CHECK ((tipo = 'ESTORNO') = (estorna_id IS NOT NULL))
);
CREATE INDEX despesa_data ON despesa (data);
-- Uma despesa só pode ser estornada uma vez (estorno sempre do valor inteiro).
CREATE UNIQUE INDEX despesa_estorno_unico ON despesa (estorna_id) WHERE estorna_id IS NOT NULL;
