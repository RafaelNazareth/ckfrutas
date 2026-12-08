-- Permissões ajustáveis pela ADMIN (doc 32, item G; Q-020). Só as ações ainda pendentes da matriz de
-- packages/dominio/src/permissoes.ts, só para OPERADOR e CONSULTA. Sem linha = vale o padrão do código.
-- "Voltar ao padrão" apaga a linha: é configuração, não registro de negócio (o histórico fica em log_alteracao).

CREATE TABLE permissao_ajuste (
  perfil text NOT NULL CHECK (perfil IN ('OPERADOR','CONSULTA')),
  acao text NOT NULL,
  permitido boolean NOT NULL,
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_por uuid REFERENCES usuario(id),
  PRIMARY KEY (perfil, acao)
);
