-- Só da versão PHP/MySQL (3ª rodada de pentest, 17/12/2026), achado loja-01-residual-2.
--
-- Chave do endereço de quem fez o pedido no site para os freios (Util::chaveIp): IPv4 inteiro; IPv6 agrupado no
-- bloco /64 (um cliente IPv6 costuma ter 2^64 endereços; contar pelo endereço exato não freava nada).
-- cliente_ip continua guardando o endereço exato (rastro); os freios contam por cliente_ip_chave.
ALTER TABLE pedido_online ADD COLUMN cliente_ip_chave VARCHAR(64) NULL;
CREATE INDEX pedido_online_espera_ip_chave ON pedido_online (status, cliente_ip_chave);
-- Pedidos antigos: IPv4 já é a própria chave. IPv6 antigos ficam nulos (a reserva vence em minutos).
UPDATE pedido_online SET cliente_ip_chave = cliente_ip WHERE cliente_ip IS NOT NULL AND cliente_ip NOT LIKE '%:%';
