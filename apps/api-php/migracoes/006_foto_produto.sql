-- Foto real do produto (enviada pela loja), servida pela própria API em /api/loja/fotos/<id>.
-- Fotos antigas NUNCA são apagadas: trocar = nova linha + produto.foto_id aponta para ela;
-- remover = produto.foto_id volta a NULL (a linha fica). O id muda a cada troca → cache "immutable" no navegador.
-- bytea no PostgreSQL → LONGBLOB (atenção ao max_allowed_packet do servidor ao gravar).
CREATE TABLE foto_produto (
  id CHAR(36) NOT NULL PRIMARY KEY,
  produto_id CHAR(36) NOT NULL,
  tipo VARCHAR(16) NOT NULL CHECK (tipo IN ('image/webp', 'image/jpeg', 'image/png')),
  dados LONGBLOB NOT NULL,
  bytes INT,
  largura INT,
  altura INT,
  credito TEXT,
  criado_por CHAR(36),
  criado_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY foto_produto_produto_idx (produto_id),
  FOREIGN KEY (produto_id) REFERENCES produto(id),
  FOREIGN KEY (criado_por) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE produto ADD COLUMN foto_id CHAR(36), ADD CONSTRAINT produto_foto_fk FOREIGN KEY (foto_id) REFERENCES foto_produto(id);
