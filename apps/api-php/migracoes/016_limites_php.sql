-- Só da versão PHP/MySQL (hospedagem compartilhada): os freios contra abuso que a API em Node guardava em memória
-- (limiteLogin.ts, limiteTaxa.ts) ficam no banco, porque no PHP cada requisição começa do zero.
CREATE TABLE limite_evento (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tipo VARCHAR(32) NOT NULL,
  chave VARCHAR(191) NOT NULL,
  ocorrido_em DATETIME(3) NOT NULL,
  KEY limite_evento_busca (tipo, chave, ocorrido_em)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE limite_bloqueio (
  tipo VARCHAR(32) NOT NULL,
  chave VARCHAR(191) NOT NULL,
  ate DATETIME(3) NOT NULL,
  PRIMARY KEY (tipo, chave)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
