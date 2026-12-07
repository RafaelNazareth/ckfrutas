-- Foto real do produto (enviada pela loja), servida pela própria API em /api/loja/fotos/<id>.
-- Fotos antigas NUNCA são apagadas: trocar = nova linha + produto.foto_id aponta para ela;
-- remover = produto.foto_id volta a NULL (a linha fica). O id muda a cada troca → cache "immutable" no navegador.
CREATE TABLE foto_produto (
  id uuid PRIMARY KEY,
  produto_id uuid NOT NULL REFERENCES produto(id),
  tipo text NOT NULL CHECK (tipo IN ('image/webp', 'image/jpeg', 'image/png')),
  dados bytea NOT NULL,
  bytes integer,
  largura integer,
  altura integer,
  credito text,
  criado_por uuid REFERENCES usuario(id),
  criado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX foto_produto_produto_idx ON foto_produto (produto_id);

ALTER TABLE produto ADD COLUMN foto_id uuid REFERENCES foto_produto(id);
