-- Só da versão PHP/MySQL (2ª rodada de pentest, 17/12/2026).
--
-- 1) loja-01-residual: o endereço (IP) de quem fez o pedido no site, para contar os pedidos AGUARDANDO_PAGAMENTO
--    simultâneos por endereço e por telefone DENTRO da transação que cria o pedido. Nulo nos pedidos antigos.
ALTER TABLE pedido_online ADD COLUMN cliente_ip VARCHAR(64) NULL;
CREATE INDEX pedido_online_espera_ip ON pedido_online (status, cliente_ip);
CREATE INDEX pedido_online_espera_telefone ON pedido_online (status, cliente_telefone);

-- 2) Trava para serializar a criação de pedidos do site: checar os limites e anotar o pedido viram uma coisa só
--    (antes, a contagem ficava fora da transação e a anotação depois do commit: em rajada passavam 11 de 10).
CREATE TABLE trava (
  nome VARCHAR(64) PRIMARY KEY
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT INTO trava (nome) VALUES ('pedido-online');

-- 3) injecao-03-bypass-sync: quem SINCRONIZOU o fiado lançado por uma venda do caixa (dono do token), além de
--    lancamento_fiado.usuario_id (quem a venda diz que vendeu). Mesmo rastro da 017 em venda/operacao_recebida.
ALTER TABLE lancamento_fiado ADD COLUMN sincronizado_por_usuario_id CHAR(36) NULL;
