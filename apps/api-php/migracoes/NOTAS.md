# Migrações MySQL/MariaDB: desvios em relação ao PostgreSQL

`001`–`015` traduzem `apps/api/migracoes/*.sql`, uma por uma e com o mesmo nome. Rodam em MySQL 5.7, MySQL 8 e MariaDB 10.x.
Foram testadas no MariaDB 10.11, com o sql_mode padrão e com o estrito. Quem portar as rotas precisa garantir o que está abaixo.

## Tipos (o que a aplicação tem de converter)
- **uuid → CHAR(36)**: o banco não valida o formato nem passa para minúsculo (o PG fazia as duas coisas).
  A aplicação valida o UUID na entrada e o grava em minúsculo. UUID malformado vira 400 na aplicação, não erro do banco.
  Exceções em **VARCHAR(36)**: `sessao_caixa.dispositivo_id`, `nota_fiscal.venda_id` e `aviso_chegada.produto_id`.
  O MariaDB recusa coluna gerada que leia coluna CHAR (por causa do sql_mode PAD_CHAR_TO_FULL_LENGTH).
- **boolean → TINYINT(1)**: o PDO devolve 0/1 (às vezes como string). Converta para `true`/`false` antes do JSON.
- **bigint**: o PDO pode devolver string. Converta para int no JSON.
- **jsonb → LONGTEXT**: `operacao_recebida.payload`, `conflito.payload`, `pedido_online.cobranca_dados`, `evento_gateway.payload`
  e `nota_fiscal.pedido`. Grave com `json_encode` e leia com `json_decode`. O banco não valida nem normaliza o JSON.
- **timestamptz → DATETIME(3)** em UTC. A conexão precisa de `SET time_zone = '+00:00'`.
  A precisão cai de micro para milissegundos, e o MySQL ARREDONDA a fração em vez de truncar: grave já com 3 casas.
  Sem fuso no valor, a aplicação monta o ISO com `Z`. Não existem `now() + interval` nem `make_interval`: use `DATE_ADD(UTC_TIMESTAMP(3), INTERVAL n DAY)`.
  Dá para usar `NOW(3)` porque a sessão está em UTC.
- **bytea → LONGBLOB** (`foto_produto.dados`): cuidado com o `max_allowed_packet` da hospedagem.
- **text**: virou VARCHAR quando a coluna é chave, índice, tem DEFAULT ou é "enum" com CHECK (VARCHAR(16/32)). O resto virou TEXT.
  Exceções: `log_alteracao.valor_*` é MEDIUMTEXT, e `nota_fiscal.xml` e `xml_cancelamento` também (TEXT para em 64 KB).
  No modo estrito, valor maior que o VARCHAR dá erro "Data too long", e não erro de CHECK. A aplicação valida antes.

## Collation
- As tabelas usam `utf8mb4_unicode_ci`, então `=`, `LIKE` e `ORDER BY` ignoram maiúscula/minúscula e acento. No PG, `=` diferenciava.
  Colunas em **utf8mb4_bin** (igualdade exata, como no PG): `usuario.login`, `codigo_barras.codigo`(+`codigo_ativo`),
  `pedido_online.idempotencia`, `pedido_online.cobranca_id`, `evento_gateway.cobranca_id`, `permissao_ajuste.acao` e `cupom.codigo`.
- `categoria.nome` (UNIQUE) ficou em `_ci`, então "Frutas" e "frutas" colidem, coisa que no PG não acontecia.
- `ILIKE` vira `LIKE` (já ignora maiúscula/minúscula e também acento). `translate()` e `NULLS LAST` não existem.
  Para `NULLS LAST`, use `ORDER BY col IS NULL, col`.

## Índices únicos parciais → coluna gerada STORED (NUNCA inserir nem atualizar essas colunas; use INSERT com lista de colunas)
| PG (índice) | MySQL |
|---|---|
| `codigo_barras_ativo_unico` (codigo) WHERE ativo | coluna `codigo_barras.codigo_ativo` + UNIQUE `codigo_barras_ativo_unico` |
| `sessao_caixa_uma_aberta` (dispositivo_id) WHERE fechada_em IS NULL | coluna `sessao_caixa.dispositivo_aberto` + UNIQUE `sessao_caixa_uma_aberta` |
| `nota_fiscal_uma_por_venda` (venda_id, ambiente) WHERE status <> 'CANCELADA' | coluna `nota_fiscal.venda_viva` + UNIQUE (`venda_viva`, `ambiente`) |
| `aviso_chegada_aberto` (produto_id, whatsapp) WHERE avisado_em IS NULL AND descartado_em IS NULL | coluna `aviso_chegada.produto_aberto` + UNIQUE (`produto_aberto`, `whatsapp`) |

Os únicos parciais `WHERE x IS NOT NULL` viraram UNIQUE comum, o que dá no mesmo porque NULLs não colidem.
São eles: `pedido_online_cobranca`, `nota_fiscal_chave` e `despesa_estorno_unico`.
Os índices parciais não únicos viraram índices comuns: `conflito_hash_payload`, `lancamento_fiado_estorna`, `devolucao_venda_sessao`, `pedido_online_pago_em` e `pedido_online_cupom`.
Dois mudaram de colunas: `pedido_online_reserva` ficou (status, reserva_ate) e `movimentacao_estoque_entrada_custo` ficou (produto_id, tipo, ocorrido_em).

**`ON CONFLICT (...) WHERE ... DO NOTHING`** (ex.: aviso_chegada) vira `INSERT IGNORE`, ou `INSERT ... ON DUPLICATE KEY UPDATE id = id`.
Atenção: `INSERT IGNORE` também engole outros erros (CHECK, FK e truncamento viram aviso). É mais seguro capturar o erro 1062.
Não há `RETURNING`: releia com SELECT depois do INSERT ou UPDATE.

## CHECKs
- O MySQL 5.7 **ignora** todos os CHECK, então a aplicação TEM de validar todos (já valida no domínio; não confiar no banco).
  O MySQL 8.0.16+ e o MariaDB aplicam os CHECK. O erro vem como 3819 no MySQL e 4025 no MariaDB.
- `~` (regex) virou `REGEXP` em `config_loja.whatsapp`, `fiscal_*.ncm/cfop/situacao_tributaria`, `aviso_chegada.whatsapp` e `cupom.codigo`.
- **`pedido_online`**: o CHECK `total = subtotal + taxa` da 005 NÃO foi criado. A 015 cria direto `pedido_online_total`
  (`total = subtotal - desconto + taxa`), porque remover CHECK não tem sintaxe comum aos três bancos.
- Os CHECK de tabela sem nome no PG receberam nome aqui: `venda_total`, `pedido_online_entrega`, `evento_pedido_online_usuario`,
  `sessao_caixa_fechamento`, `sessao_caixa_conferencia`, `nota_fiscal_cancelamento`, `nota_fiscal_chave_obrigatoria`,
  `despesa_estorno`, `cupom_percentual` e `cupom_validade`.

## Outros
- `pedido_online.numero` (IDENTITY) → `BIGINT AUTO_INCREMENT UNIQUE`. Não envie no INSERT; leia com SELECT pelo id.
  Pode pular números quando um INSERT falha (no PG também).
- Todas as FKs ficaram em cláusula de tabela, porque o MySQL ignora `REFERENCES` escrito na coluna. Nenhuma tem ON DELETE/UPDATE.
- `config_loja`: a linha id=1 é inserida com `INSERT IGNORE`.
- `016_limites_php.sql` não é tradução: foi criado por outro agente, para os limites de login e taxa da versão PHP.
