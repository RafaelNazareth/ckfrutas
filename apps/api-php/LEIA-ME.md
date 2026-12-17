# API em PHP + MySQL (hospedagem compartilhada HostGator)

Reescrita da `apps/api` (Fastify + PostgreSQL) para rodar no **Plano M da HostGator** (cPanel, PHP 8.1+, MySQL/MariaDB,
sem Node, sem Docker). As telas (`apps/web`, `apps/loja`) **não mudam**: o contrato HTTP (rotas, JSON, status,
mensagens de erro) é **idêntico** ao da API em Node. A fonte da verdade do comportamento é `apps/api/src` + `apps/api/test`.

## Estrutura
- `publico/index.php` — ponto de entrada (vai para `public_html/api/` no servidor) + `.htaccess`.
- `src/Nucleo/` — App (roteador + erros), Req, Resposta, Banco (PDO), V (validação estilo zod), Util, Limites, Migrador.
- `src/Dominio/` — cópia em PHP das regras de `packages/dominio` que o SERVIDOR usa (a fonte continua lá).
- `src/Rotas/<Grupo>.php` — um arquivo por arquivo de `apps/api/src/rotas/*.ts`, com `public static function registrar(App $app)`.
- `migracoes/*.sql` — as mesmas migrações, traduzidas para MySQL (ver `migracoes/NOTAS.md`). `016_limites_php.sql`, `017_sincronizado_por.sql`, `018_freios_pedido_rastro_fiado.sql` e `019_chave_ip_pedido.sql` são só do PHP.
- `config.exemplo.php` → `config.php` (fora do git e fora do public_html).

## Rodar e testar local
- Banco: MariaDB portátil em `C:\Users\rapha\ferramentas` (porta 3307, root/dev).
- Servidor: `bash apps/api-php/dev/servidor.sh 8090` (usa `config.dev.php`, que liga o modo de teste).
- Testes (os MESMOS da API em Node, por HTTP): `cd apps/api && TESTE_API_PHP=http://127.0.0.1:8090 npx vitest run test/api.test.ts --no-file-parallelism`
  (o servidor embutido do PHP atende uma requisição por vez: sempre `--no-file-parallelism`).
  Testes que injetam gateway/emissor/falhas de banco em TypeScript falham com "não se aplica à API em PHP": é esperado.

## Convenções ao portar uma rota
1. **Contrato idêntico**: mesmo caminho, método, nomes de campos (camelCase como no TS), tipos JSON, status (201/204/409…)
   e as MESMAS mensagens de erro em português. Leia o TS e o teste correspondente.
2. **Segurança**:
   - SQL **sempre** com parâmetros (`?` ou `$1…`). **Nunca** interpolar valor vindo do usuário em SQL. Nome de coluna/ordem
     dinâmico só a partir de lista fixa no código (whitelist).
   - Toda rota interna chama `$req->exigir('<acao>')` antes de qualquer coisa (mesma ação do TS).
   - Senhas: `Util::gerarHashSenha` / `Util::conferirSenha` (password_hash). Token de sessão: só o hash SHA-256 no banco.
   - Validação de entrada com `V::validar(V::object([...]), $req->corpo)` espelhando o schema zod.
3. **Erros**: regra de negócio → `throw new ErroValorInvalido('...')` (400); HTTP → `throw new ErroHttp(status, msg)`.
   Chave repetida (1062) → 409 e FK (1452) → 400 são automáticos no App.
4. **Respostas**: devolver array (JSON 200) ou `Resposta::json($corpo, 201)` / `Resposta::vazia(204)` / `Resposta::bruta(...)`.
   Objeto vazio no JSON: use `new \stdClass()` (array vazio vira `[]`).
5. **SQL MySQL** (tem de funcionar em MySQL 5.7, 8 e MariaDB 10.x):
   - `now()` → `NOW(3)` (a conexão está em UTC). `+ interval '7 days'` → `+ INTERVAL 7 DAY`. `make_interval(days => $3)` → `INTERVAL ? DAY`.
   - `ON CONFLICT ... DO UPDATE` → `ON DUPLICATE KEY UPDATE col = VALUES(col)`; `DO NOTHING` → `INSERT IGNORE` (cuidado: IGNORE engole outros erros; prefira checar antes).
   - `RETURNING` não existe: gere o id no PHP (`Util::uuidv7()`) e faça SELECT depois.
   - `FILTER (WHERE x)` → `SUM(CASE WHEN x THEN ... ELSE 0 END)`. `ILIKE` → `LIKE` (o collation já ignora maiúsculas/acentos).
   - `::int`, `::text` etc. → remover ou `CAST(x AS SIGNED)`/`CAST(x AS CHAR)`. `count(*)::int` → `COUNT(*)` (já vem int).
   - Sem CTE (`WITH`), sem window functions (`OVER`), sem `JSON_*`, sem `SKIP LOCKED`, sem `RETURNING`, sem `DISTINCT ON`
     (use subconsulta/GROUP BY). `FOR UPDATE` pode. `ONLY_FULL_GROUP_BY` pode estar ligado: agrupe por todas as colunas não agregadas.
   - Booleanos: `WHERE ativo` → `WHERE ativo = 1`. `true/false` literais funcionam.
   - `string_agg` → `GROUP_CONCAT(... SEPARATOR ', ')`. `array_agg` → buscar em outra consulta e montar no PHP.
   - `jsonb` vira LONGTEXT: grave com `json_encode` (o Banco já codifica array/objeto passado como parâmetro) e leia com `json_decode($v, true)`.
   - Data local da loja: `DATE(CONVERT_TZ(col, '+00:00', '-03:00'))` (São Paulo = UTC-3 fixo) ou calcule o intervalo em UTC
     no PHP com `Util::inicioDoDiaUtc('AAAA-MM-DD')`. Não usar fuso por nome (o servidor pode não ter as tabelas de fuso).
   - `GREATEST/LEAST/COALESCE` funcionam. Divisão inteira: `DIV`. `ROUND` de inteiro: cuidado com DECIMAL → já vira int no PHP.
6. **Leitura de colunas** (o Banco converte pelo tipo da coluna): DATETIME → ISO com Z (igual ao `toISOString()` do Node);
   TINYINT(1) → bool; inteiros → int; SUM/AVG (DECIMAL) → int (ou float). **Expressões** que devolvem 0/1 (ex.:
   `x IS NOT NULL AS tem`, `COUNT(*) > 0`) **não** viram bool: converta com `(bool)`. Aliases: no MySQL use
   `AS criadoEm` (sem aspas duplas; se precisar, crase).
7. **Datas recebidas** do cliente (ISO com fuso): converta com `Util::instante($iso)` e passe o DateTimeImmutable como parâmetro
   (o Banco grava em UTC). Recusar futuro (> 5 min) como o `instanteOpcional` do TS.
8. **Transação**: `$req->banco->transacao(function (Banco $tx) { ... })`. Use `FOR UPDATE` onde o TS usa.
9. Estado "em memória" do Node (Map, cache, setInterval) não existe no PHP: guarde no banco (ex.: `Limites`) ou recalcule.
10. Comentários e mensagens em português; dinheiro em centavos (int), quantidade em milésimos (int).
