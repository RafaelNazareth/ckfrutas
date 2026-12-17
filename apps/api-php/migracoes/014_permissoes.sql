-- Permissões ajustáveis pela ADMIN (doc 32, item G; Q-020). Só as ações ainda pendentes da matriz de
-- packages/dominio/src/permissoes.ts, só para OPERADOR e CONSULTA. Sem linha = vale o padrão do código.
-- "Voltar ao padrão" apaga a linha: é configuração, não registro de negócio (o histórico fica em log_alteracao).

CREATE TABLE permissao_ajuste (
  perfil VARCHAR(16) NOT NULL CHECK (perfil IN ('OPERADOR','CONSULTA')),
  acao VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
  permitido TINYINT(1) NOT NULL,
  atualizado_em DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  atualizado_por CHAR(36),
  PRIMARY KEY (perfil, acao),
  FOREIGN KEY (atualizado_por) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
