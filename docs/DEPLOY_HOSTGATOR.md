# Publicar no HostGator (Plano M, cPanel)

A API passou para **PHP + MySQL** (`apps/api-php`) para rodar em hospedagem compartilhada. As telas são as mesmas.
O caminho com Docker num servidor próprio (`docs/DEPLOY.md`) continua valendo se um dia mudar para VPS.

## Como fica no servidor

```
/home/<usuário>/
├── frutas-api/          ← API PHP (NÃO é pública): src, migracoes, ferramentas, config.php, dados/
├── public_html/         ← LOJA ONLINE (domínio principal, ex.: ckfrutas.com.br)
│   └── api/             ← ponte para a API (index.php + .htaccess)
└── sistema_html/        ← SISTEMA: retaguarda + caixa (subdomínio, ex.: sistema.ckfrutas.com.br)
    └── api/             ← ponte para a mesma API
```

Os dois endereços usam **a mesma API e o mesmo banco**: o estoque do site é o mesmo do caixa.

## Passo a passo (uma vez)

1. **PHP 8.3** — cPanel → *Selecionar versão do PHP* (ou *MultiPHP Manager*): escolha 8.3 (mínimo 8.1; a nota fiscal
   direta pede 8.3). Em *Extensões*, deixe marcadas: `pdo_mysql`, `mbstring`, `openssl`, `curl`, `intl`, `fileinfo`,
   `gd`, `zip`, `soap`, `dom`/`xml`.
2. **Banco** — cPanel → *Bancos de dados MySQL*: crie o banco (ex.: `usuario_frutas`), um usuário com senha forte e
   dê **todos os privilégios** desse usuário nesse banco. Anote nome, usuário e senha.
3. **Subdomínio** — cPanel → *Domínios* (ou *Subdomínios*): crie `sistema.SEU-DOMINIO` com a raiz do documento
   `/home/<usuário>/sistema_html` (fora do `public_html`).
4. **HTTPS** — cPanel → *SSL/TLS Status*: rode o AutoSSL para o domínio e o subdomínio (cadeado nos dois).
5. **Montar os pacotes** no PC (na pasta do projeto):
   ```
   node deploy/hostgator/montar.mjs --loja https://SEU-DOMINIO --sistema https://sistema.SEU-DOMINIO
   ```
   Gera `deploy/hostgator/saida/frutas-api.zip`, `public_html.zip` e `sistema_html.zip`.
6. **Enviar** — cPanel → *Gerenciador de Arquivos*:
   - crie a pasta `/home/<usuário>/frutas-api`, envie `frutas-api.zip` para ela e *Extrair*;
   - envie `public_html.zip` para `public_html` e *Extrair* (apague antes a página padrão `index.html`/`default.htm`
     da HostGator, se houver);
   - envie `sistema_html.zip` para `sistema_html` e *Extrair*.
   - Mostre arquivos ocultos (Configurações → *Show Hidden Files*) e confira que os `.htaccess` vieram.
7. **Configurar** — em `frutas-api/`, copie `config.exemplo.php` para `config.php` e edite: dados do banco do passo 2,
   `'pastaDados' => __DIR__ . '/dados'`, `'pagamentoGateway' => 'infinitepay'` com o bloco `'infinitepay'` (InfiniteTag da conta e o endereço
   https do site; no app da InfinitePay, ative **Habilitar checkout integrado**), e acrescente
   `'tokenInstalacao' => '<um texto aleatório de 32+ letras>'`. Permissão do `config.php`: 600.
8. **Instalar** — abra `https://sistema.SEU-DOMINIO/api/instalar.php?token=<o token>`: aplica as migrações e pede a
   primeira administradora (nome, login, senha). Depois **apague** `public_html/api/instalar.php` e
   `sistema_html/api/instalar.php` e tire o `tokenInstalacao` do `config.php`.
9. **Testar** — `https://sistema.SEU-DOMINIO/api/saude` deve mostrar `{"ok":true,"banco":true}`. Entre no sistema,
   preencha *Dados da loja* (nome, cidade), cadastre um produto marcado "vende no site" e veja no site.
   **Pagamento real de teste**: faça um pedido de R$ 1,00–5,00 no site, pague com Pix na InfinitePay e confira que o
   pedido vira "Pago" sozinho em *Pedidos do site* (a InfinitePay não tem ambiente de teste). Depois estorne pelo app.
10. **Cron** (reservas do site vencidas) — cPanel → *Cron Jobs*, a cada 5 minutos:
    `php /home/<usuário>/frutas-api/ferramentas/expirar-reservas.php /home/<usuário>/frutas-api/config.php`
    (o site também expira sozinho ao listar pedidos; o cron só deixa o estoque livre mais cedo).
11. **Backup** — cPanel → *Backup*: baixe o banco (MySQL) toda semana; a HostGator também faz backup, mas não conte só com ele.

## Atualizar uma versão

Rode o passo 5 de novo, envie e extraia **por cima** (o `config.php` e a pasta `dados/` não estão nos zips, então não
são apagados). Se a versão trouxer migração nova, recoloque o `instalar.php` (está no zip) com o token e abra a URL;
depois apague de novo.

## Segurança (o que já está feito)
- Senhas com `password_hash` (bcrypt); sessão por token aleatório guardado só como hash SHA-256; freio de senha errada
  (5 por login / 20 por IP em 15 min) guardado no banco.
- Todo SQL com parâmetros (sem montar SQL com texto do usuário) — proteção contra SQL injection.
- A API e o `config.php` ficam fora da pasta pública; `.htaccess` nega acesso à pasta `frutas-api` e a arquivos ocultos.
- HTTPS obrigatório (redireciona), HSTS, `nosniff`, `X-Frame-Options: DENY`.
- Permissões por perfil em toda rota interna; só ADMIN altera produto/preço e dados da loja.
- Rotas de teste (`/api/_teste/*`) só existem com `'teste' => true`, que **nunca** vai no `config.php` de produção.

## Revisão de segurança de 17/12/2026 (acréscimo)
- **Freio de senha** agora é por par login+endereço (5 erros em 15 min) e por endereço (20): um estranho que sabe o
  login (ex.: "ketlyn") não tranca mais a dona fora do sistema. Contra muitos endereços no mesmo login, cada tentativa
  espera ~1 s depois de 10 erros (sem negar a senha certa). Login inexistente gasta o mesmo tempo (bcrypt) que senha errada.
- **Loja**: no máximo 10 pedidos NOVOS por hora do mesmo endereço (Q-045); id do pedido (idempotência) tem de ser UUID e
  só devolve o pedido já criado se o telefone bater; o mesmo produto não entra duas vezes (UUID maiúsculo/minúsculo).
- **Aviso do gateway** (webhook): corpo de até 16 KB, 120 por 10 min por endereço, e aviso sem cobrança conhecida não grava nada.
- **Caixa**: venda enviada por OPERADOR em nome de outra pessoa vira conflito AUTORIA_DIFERENTE; data com mais de 7 dias
  vira DATA_RETROATIVA (Q-044); a venda guarda quem sincronizou (migração **017** — rodar o `instalar.php` ao atualizar).
- **Tetos** de valores (custo, quantidade, ajuste, margem, cupom, caixa): número absurdo recebe 400 em vez de quebrar relatórios.
- Respostas da API saem com `Cache-Control: no-store`.
- **.htaccess** dos sites: `/.well-known/acme-challenge` e `pki-validation` liberados (renovação do certificado);
  redirecionamento HTTPS não aceita mais `X-Forwarded-Proto` do cliente; `Content-Security-Policy` (o `montar.mjs` calcula
  o hash do script do tema) e `Permissions-Policy`; cache "para sempre" só em `/assets/` (o `sw.js` ficava preso 1 ano).
- **Depois de subir**: (1) `curl -I http://SEU-DOMINIO/.well-known/acme-challenge/x` deve dar 404 (não 403) e em
  cPanel > SSL/TLS Status rode "Run AutoSSL"; (2) `curl -I https://sistema.SEU-DOMINIO/sw.js` deve trazer `no-cache`;
  (3) abra a loja e o caixa e confira o console do navegador (F12) sem erro de "Content Security Policy";
  (4) **apague `public_html/default.html`** (página padrão da HostGator) e a pasta `cgi-bin` vazia, se existir.

## Revisão de segurança de 17/12/2026 — 2ª rodada (acréscimo)
- **Migração 018** (rodar o `instalar.php` ao atualizar): endereço do pedido do site, trava da criação de pedidos e
  quem sincronizou o fiado lançado pelo caixa.
- **Loja**: além dos 10 pedidos novos por hora, no máximo **2 pedidos aguardando pagamento** por endereço e por telefone
  (Q-046), conferidos dentro da transação do pedido (pedidos em rajada não furam mais o limite); um pedido reserva no
  máximo metade do disponível de cada produto, menos em estoque pequeno (até 5 kg/5 un., Q-047).
- **Caixa**: venda sincronizada com quantidade/preço acima dos tetos, total acima de R$ 100 milhões (Q-048) ou data
  antes de 2000 fica REJEITADA (com o motivo) em vez de aplicada.
- **Compra**: total acima de R$ 100 milhões ou quantidade somada do mesmo produto acima do teto: 400.
- **Relatórios**: valores gigantes já gravados no banco não derrubam mais os relatórios (saturam no maior inteiro exato).
- **Textos** (clientes, produtos, fornecedores, categorias, usuários, despesas, caixa, pedido do site): caracteres de
  controle e marcas invisíveis de direção (ex.: U+202E) são retirados ao gravar (`Nucleo/Texto.php`).

