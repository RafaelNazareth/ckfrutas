# Colocar o Sistema Frutas no ar (produção)

> Para o desenvolvedor. Escrito em 12/11/2026. A hospedagem **ainda não foi escolhida pela cliente** (Q-022, doc 12).
> Este guia usa um **VPS Linux comum com Docker**, porque roda em qualquer provedor e é fácil de levar para outro.
> No fim há um caminho **sem servidor próprio** (Render + Postgres gerenciado).

Arquivos deste guia (pasta `deploy/`):

| Arquivo | Para quê |
|---|---|
| `Dockerfile` | Gera as imagens: `api` (Node 24, usuário sem privilégios, healthcheck em `/api/saude`) e `web` (Caddy com os sites prontos). |
| `docker-compose.yml` | Sobe tudo: `postgres` 17 (com volume), `api` e `web` (Caddy com HTTPS automático). |
| `Caddyfile` | HTTPS, cabeçalhos de segurança, cache dos arquivos e repasse de `/api` para a API. |
| `env.exemplo` | Modelo do `deploy/.env` (só nomes e valores fictícios). |
| `backup.sh` / `restaurar.sh` | Backup diário com rotação e restauração com confirmação. |
| `systemd/frutas-backup.*` | Agendamento do backup (03:30 todo dia). |

---

## 1. Como fica no ar (endereços)

**Escolha feita: dois endereços.**

| Endereço (exemplo) | O que abre |
|---|---|
| `https://sistema.ckfrutas.com.br` | Retaguarda + **caixa** (o app que se instala no PC da loja) |
| `https://ckfrutas.com.br` | **Loja online** (site de compras) |

Nos dois, `/api/...` vai para a mesma API. Assim o caixa e a loja falam com a API **no próprio endereço**, sem configuração de CORS.

**Por que não `ckfrutas.com.br/sistema`?** O caixa é um PWA. O build dele usa caminhos a partir da raiz (`/`, `/sw.js`, `/assets/...`), e o service worker controla tudo abaixo de onde está. Numa subpasta seria preciso mudar o build do `apps/web`, e o caixa e a loja dividiriam o mesmo "dono" de cache no navegador. Subdomínio separado é mais simples e mais seguro.

Os nomes ficam no `deploy/.env` (`DOMINIO_SISTEMA` e `DOMINIO_LOJA`). Pode ser qualquer par, por exemplo `caixa.ckfrutas.com.br` e `loja.ckfrutas.com.br`.

---

## 2. Contratar o servidor (VPS)

**Tamanho:** 2 vCPU e 4 GB de RAM bastam com folga (Postgres + API + Caddy usam menos de 1 GB parados).
O que pesa é **gerar o build** no próprio servidor (Vite). Com 2 GB, crie 2 GB de swap (passo 4).
**Sistema:** Ubuntu 24.04 LTS ou Debian 12.

Preços consultados em 12/11/2026 (confira antes de contratar; promoções mudam):

| Opção | Plano | Custo aproximado | Onde fica | Observação |
|---|---|---|---|---|
| **Hostinger VPS** | KVM 1: 1 vCPU, 4 GB, 50 GB NVMe | **R$ 29,99/mês** só pagando 24 meses (R$ 719,76); renova a R$ 59,99 | **Brasil** (ou EUA) | Em reais. KVM 2 (2 vCPU, 8 GB): R$ 42,99/mês no mesmo esquema, renova a R$ 77,99. Fonte: hostinger.com/br/servidor-vps |
| **Hetzner Cloud** | menor plano compartilhado | a partir de **€ 5,49/mês** (sem imposto), por hora, sem fidelidade | Alemanha, Finlândia, EUA, Singapura | Muito barato, mas longe (~120–200 ms do Brasil). O caixa funciona offline, então a distância incomoda pouco; a loja fica um pouco mais lenta. Fonte: hetzner.com/cloud |
| **DigitalOcean** | Basic 2 vCPU / 4 GB / 80 GB | **US$ 24/mês** (1 GB: US$ 6; 2 GB: US$ 12) | EUA/Europa (sem Brasil) | Painel simples, cobrança por hora em dólar. Fonte: digitalocean.com/pricing/droplets |
| Vultr / Akamai (Linode) | 2 vCPU / 4 GB em **São Paulo** | ~US$ 30–34/mês | Brasil | Valores de agregadores (cloud-mercato, valebyte); confirmar no site. |

**Sugestão:** se a cliente aceita pagar adiantado, **Hostinger KVM 1 ou KVM 2 no Brasil** (custo em reais e servidor perto). Se não quer adiantar, **Hetzner** ou **DigitalOcean** por mês.
Combine **por escrito quem é o titular e quem paga** (doc 12, D-10). O ideal é a conta ficar no nome da loja, com acesso do desenvolvedor.

**Domínio:** `.com.br` no Registro.br custa cerca de R$ 40/ano e precisa do CPF ou CNPJ do titular.

---

## 3. Apontar o DNS

No painel onde o domínio está (Registro.br ou Cloudflare), crie:

| Tipo | Nome | Valor |
|---|---|---|
| A | `@` (o próprio `ckfrutas.com.br`) | IP do VPS |
| A | `sistema` | IP do VPS |
| A | `www` (opcional) | IP do VPS |
| AAAA | os mesmos nomes | IPv6 do VPS (só se o VPS tiver) |

Se usar Cloudflare, deixe a nuvem **cinza** (só DNS) pelo menos no primeiro dia, para o Caddy conseguir o certificado.
Confira com `nslookup sistema.ckfrutas.com.br` antes de subir: o IP precisa ser o do VPS.

Para o `www` redirecionar para a loja, tire o comentário do bloco `www.` no fim do `deploy/Caddyfile`.

---

## 4. Preparar o servidor (uma vez)

Entre como root (`ssh root@IP`) e rode:

```bash
# Atualizar e instalar o básico
apt update && apt -y upgrade
apt -y install ca-certificates curl ufw fail2ban unattended-upgrades rsync
dpkg-reconfigure -f noninteractive unattended-upgrades   # atualizações de segurança automáticas
timedatectl set-timezone America/Sao_Paulo

# Docker oficial (inclui o "docker compose")
curl -fsSL https://get.docker.com | sh

# Usuário de trabalho (não use root no dia a dia)
adduser deploy
usermod -aG docker,sudo deploy
mkdir -p /home/deploy/.ssh && cp ~/.ssh/authorized_keys /home/deploy/.ssh/ && chown -R deploy:deploy /home/deploy/.ssh

# Firewall: só SSH, HTTP e HTTPS
ufw default deny incoming && ufw default allow outgoing
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp
ufw enable

# Swap de 2 GB (se o VPS tiver 2 GB de RAM ou menos)
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

> **Atenção, Docker e firewall:** porta publicada pelo Docker (`ports:`) passa **por fora** do `ufw`. Por isso o `docker-compose.yml` só publica 80 e 443 (Caddy). O Postgres e a API ficam só na rede interna. Não acrescente `ports:` neles.

**SSH só por chave** (faça DEPOIS de testar que `ssh deploy@IP` entra com a sua chave):

```bash
sudo tee /etc/ssh/sshd_config.d/10-seguranca.conf <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
EOF
sudo systemctl restart ssh
```

---

## 5. Subir o sistema (primeira vez)

O projeto não está no git ainda. Copie a pasta do seu PC para o servidor **sem** `node_modules`, `dist`, bancos de desenvolvimento e `.env`:

```bash
# no seu PC (Git Bash), na pasta do projeto:
rsync -av --delete \
  --exclude node_modules --exclude dist --exclude 'dados-*' --exclude '.env' --exclude '.env.*' \
  --exclude .claude --exclude .playwright-mcp --exclude prototipos \
  ./ deploy@IP:/opt/frutas/
```

(Quando o projeto estiver no GitHub: `git clone` em `/opt/frutas` e, nas atualizações, `git pull`.)

No servidor:

```bash
sudo mkdir -p /opt/frutas && sudo chown deploy:deploy /opt/frutas   # se ainda não existir
cd /opt/frutas
cp deploy/env.exemplo deploy/.env
chmod 600 deploy/.env
openssl rand -hex 24          # copie e use como POSTGRES_PASSWORD
nano deploy/.env              # preencha domínios, e-mail, senha do banco e o primeiro admin

docker compose -f deploy/docker-compose.yml up -d --build
docker compose -f deploy/docker-compose.yml ps          # os 3 devem ficar "healthy"/"running"
docker compose -f deploy/docker-compose.yml logs -f api # ver as migrações e "administrador inicial criado"
```

O primeiro build demora alguns minutos. Abra `https://sistema.SEU-DOMINIO` e `https://SEU-DOMINIO`: o cadeado (HTTPS) já deve aparecer.

Dica: para não digitar `-f deploy/docker-compose.yml` sempre, crie um atalho:
`echo "alias dc='docker compose -f /opt/frutas/deploy/docker-compose.yml'" >> ~/.bashrc` e use `dc ps`, `dc logs -f api`…

---

## 6. Primeiro administrador

Duas formas:

1. **Pelo `.env` (mais simples):** com o banco vazio, a API cria o ADMIN com `ADMIN_LOGIN`, `ADMIN_SENHA` e `ADMIN_NOME`.
   Depois de entrar, **apague essas três linhas** do `deploy/.env` e rode `dc up -d` de novo.
2. **Pelo terminal (banco já em uso, ou para criar outros usuários):**
   ```bash
   dc exec -e SENHA='senha-forte-aqui' api node --import tsx src/scripts/criar-usuario.ts --nome "Ketlyn" --login ketlyn --perfil ADMIN
   ```
   Perfis: `ADMIN`, `OPERADOR` (caixa), `CONSULTA`.

---

## 7. Trocar o gateway de pagamento (quando a cliente escolher)

**Para ir ao ar antes de integrar o banco (doc 32, 08/12/2026): `PAGAMENTO_GATEWAY=pix-manual`.**
- A Ketlyn cadastra a chave Pix em **Dados da loja** (menu Administração). O site mostra um QR Pix de verdade com o valor do pedido e o identificador `CKPEDIDO<nº>`.
- Quando o Pix cai na conta, ela (ADMIN) clica **Confirmar recebimento do Pix** em Pedidos do site: o pedido vira "Pago" e o estoque baixa.
- A reserva espera 60 minutos. Se o Pix chegar depois, ainda dá para confirmar (o painel avisa se o estoque ficou negativo).
- Cartão fica desligado no site até o banco/gateway ser integrado.

Hoje só existe o `simulado`: nenhum dinheiro é cobrado. No servidor, o botão "Simular pagamento aprovado" fica **bloqueado pelo Caddy** (`SIMULAR_PAGAMENTO=bloqueado`). Para uma apresentação, use `SIMULAR_PAGAMENTO=liberado` e `dc up -d web`.

**Enquanto o gateway for o simulado, decida com a cliente se a loja fica no ar com pedidos reais** (pedido "pago" na retirada) ou em modo demonstração (`LOJA_API_URL=` vazio no `.env`, depois `dc up -d --build web`).

Quando houver gateway real (passos do código em `apps/api/src/pagamento/gateway.ts`):

1. O colega cria `src/pagamento/<nome>.ts` e o `case '<nome>'`. As credenciais vêm **só de variável de ambiente**.
2. No `deploy/.env`: `PAGAMENTO_GATEWAY=<nome>` e as credenciais (ex.: `MERCADOPAGO_ACCESS_TOKEN=...`).
3. No `deploy/docker-compose.yml`, serviço `api` → `environment`: acrescente cada variável nova (há um exemplo comentado).
4. No painel do gateway, cadastre o webhook: `https://SEU-DOMINIO/api/loja/webhook/<nome>`.
5. Se o gateway usar **script ou janela embutida** na página (não só um link de pagamento), acrescente o domínio dele na `Content-Security-Policy` da loja no `deploy/Caddyfile` (`script-src`, `frame-src`, `connect-src`).
6. Atualize a versão (passo 8). Teste primeiro com as credenciais **de teste** do gateway.

---

## 8. Atualizar para uma versão nova

```bash
# 1. backup antes de qualquer atualização
sudo bash /opt/frutas/deploy/backup.sh antes-update
# 2. trazer o código novo (rsync do passo 5, ou git pull)
# 3. mudar VERSAO no deploy/.env (ex.: 2026-12-01) e reconstruir
cd /opt/frutas && dc up -d --build
dc logs --tail 50 api      # migrações novas aparecem aqui
```

- As **migrações** são aplicadas sozinhas quando a API sobe. Regra do projeto: só **acrescentar** arquivos novos em `apps/api/migracoes/`, nunca editar um já aplicado.
- O **caixa** não troca de versão no meio de uma venda: aparece o aviso de versão nova e ele espera a fila de vendas esvaziar.
- **Voltar para a versão anterior:** as imagens antigas ficam com a etiqueta da `VERSAO` antiga. Volte o `VERSAO` no `.env` e rode `dc up -d` (sem `--build`). Se a versão nova tiver uma migração, o banco não volta sozinho: restaure o backup `antes-update` (passo 9).
- Limpeza de vez em quando: `docker image prune` (apaga só imagens sem uso).

---

## 9. Backup e restauração

**O que é guardado:** o banco inteiro (vendas, fiado, clientes, produtos, **fotos** e pedidos). A API não grava nada fora do banco.
**Formato:** `pg_dump` "custom", já compactado. Cada arquivo é conferido com `pg_restore --list` logo depois de gerado.
**Rotação:** 7 diários + 4 semanais (domingo) + 6 mensais (dia 1), em `/var/backups/frutas/{diario,semanal,mensal}`. Backups avulsos (com etiqueta) ficam em `avulso/` e não são apagados sozinhos.

**Agendar (uma vez):**

```bash
sudo cp /opt/frutas/deploy/systemd/frutas-backup.* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now frutas-backup.timer
sudo systemctl start frutas-backup.service      # roda um agora, para testar
journalctl -u frutas-backup.service -n 20       # resultado
systemctl list-timers frutas-backup.timer       # próxima execução
```

Prefere cron? `sudo crontab -e` e: `30 3 * * * /usr/bin/bash /opt/frutas/deploy/backup.sh >> /var/log/frutas-backup.log 2>&1`

**Cópia para fora do servidor (muito recomendado).** Se o VPS some, o backup some junto.
Instale `rclone` (`apt install rclone`), rode `rclone config` uma vez (Backblaze B2, Cloudflare R2, S3 ou Google Drive da loja) e descomente `RCLONE_DESTINO` em `frutas-backup.service`.
Os backups têm dados pessoais (LGPD): use um bucket **privado**.

**Restaurar:**

```bash
ls -lh /var/backups/frutas/diario/
sudo bash /opt/frutas/deploy/restaurar.sh /var/backups/frutas/diario/frutas-2026-11-12_033001.dump
```

O script pede para digitar `RESTAURAR`. Antes de apagar, ele faz um backup do estado atual em `avulso/` (para dar para voltar atrás).
Em seguida, para a API, restaura tudo **numa transação só** (se der erro, nada muda) e sobe a API de novo.

**Treine a restauração** uma vez por mês (ou depois de mudar algo no backup). Backup que nunca foi restaurado não é garantia.

**Postgres gerenciado (Render, Neon…):** use `MODO=local DATABASE_URL=... bash deploy/backup.sh` de outra máquina que tenha `pg_dump` 17 ou mais novo.

---

## 10. Checklist de segurança

- [ ] SSH só por chave, sem root (passo 4). `fail2ban` instalado.
- [ ] `ufw` ativo com só 22, 80 e 443. Nenhum `ports:` no Postgres ou na API.
- [ ] `unattended-upgrades` ligado. Reiniciar o VPS quando pedir (`/var/run/reboot-required`), fora do horário da loja.
- [ ] `deploy/.env` com `chmod 600`, senha do banco gerada (`openssl rand -hex 24`), linhas `ADMIN_*` apagadas depois do primeiro acesso.
- [ ] Senhas fortes para os usuários do sistema. Um usuário por pessoa; o caixa usa perfil `OPERADOR`.
- [ ] Backup agendado **e** cópia para fora do servidor **e** uma restauração de teste feita.
- [ ] `SIMULAR_PAGAMENTO=bloqueado` enquanto não houver demonstração.
- [ ] HTTPS testado: <https://www.ssllabs.com/ssltest/> (nota A esperada) e cabeçalhos em <https://securityheaders.com>.
- [ ] Imagens atualizadas de vez em quando: `dc pull && dc up -d --build` (traz correções do Postgres e do Caddy).
- [ ] Painel do provedor com autenticação em dois fatores. Conta e domínio no nome da loja (D-10).

O que já vem pronto: HTTPS com renovação automática (Caddy), HSTS de 1 ano, `Content-Security-Policy` sem script de fora,
`X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, retaguarda com `noindex`, API sem privilégios de root e com disco só leitura,
logs com tamanho limitado (10 MB × 5 por serviço).

**Freio de senha (feito em 12/11/2026):** 5 senhas erradas no mesmo login em 15 min bloqueiam aquele login por 15 min; 20 erros do mesmo endereço IP bloqueiam o endereço (`apps/api/src/limiteLogin.ts`). Atrás do Caddy, a API usa o IP real do cliente porque o compose define `CONFIAR_PROXY=sim`. **Não** defina essa variável se a API ficar exposta sem o Caddy na frente. `/api/saude` também confere o banco e devolve 503 se ele não responder.
Até isso entrar no código, senhas fortes são essenciais.

---

## 11. No PC da loja: instalar o caixa

1. Abra o **Chrome** ou o **Edge** e entre em `https://sistema.SEU-DOMINIO`. Faça login.
2. Instale como aplicativo:
   - **Chrome:** ícone de instalar na barra de endereço (um monitor com seta), ou menu ⋮ → *Transmitir, salvar e compartilhar* → *Instalar página como app*.
   - **Edge:** menu … → *Aplicativos* → *Instalar este site como um aplicativo*.
3. O app abre em janela própria, com o ícone da CK Frutas. Clique com o botão direito no ícone da barra de tarefas → **Fixar na barra de tarefas**.
   Para abrir junto com o Windows: no Chrome, `chrome://apps` → botão direito no app → *Abrir ao iniciar o sistema*; no Edge, `edge://apps` → *Iniciar automaticamente*.
4. Abra o **Caixa** uma vez **com internet**: ele baixa o catálogo e as fotos para funcionar sem internet.
5. Se o caixa pedir permissão de **armazenamento persistente**, aceite (o Windows não apaga as vendas guardadas).

**Se a internet cair:**
- O caixa **continua vendendo**. Aparece "Sem internet · N vendas guardadas". As vendas ficam guardadas neste computador e vão sozinhas quando a internet voltar.
- Fiado, estoque, relatórios e pedidos do site precisam de internet. Anote no papel e lance depois.
- **Não** limpe os dados do navegador, não use janela anônima e não desinstale o app enquanto houver vendas "aguardando envio". Isso apagaria as vendas que ainda não subiram.
- Se o computador for trocado, antes confira que a fila está vazia ("tudo enviado").
- A loja online não depende da internet da loja: ela continua no ar no servidor.

**Atualização do caixa:** quando houver versão nova, aparece um aviso. A troca só acontece com a fila vazia.

---

## 12. Caminho alternativo: sem servidor próprio (PaaS)

Para quem não quer administrar um VPS. Custos do doc 12 (28/10/2026).

| | **Render (API) + Postgres gerenciado** | **VPS (este guia)** |
|---|---|---|
| Custo | API US$ 7 + Postgres (Render ~US$ 6 + disco, ou Neon por uso, em São Paulo) → **~US$ 7–15/mês** | R$ 30–60/mês (ou € 5,49 a US$ 24) |
| Manutenção | Nenhuma de sistema operacional. HTTPS, deploy por git e backup do banco vêm prontos (nos planos pagos). | Você cuida de atualização, firewall e backup. |
| Desempenho | API nos EUA. Com banco no Brasil (Neon), cada consulta paga ~120–150 ms de ida e volta. | Tudo na mesma máquina (rápido). |
| Moeda | Dólar | Real (Hostinger) ou euro/dólar |
| Prender-se ao provedor | Médio (mas a API é um container comum) | Baixo |

**Como montar no Render:**
1. **Postgres:** crie o banco (Render Postgres ou Neon). Confira se a codificação é **UTF8** (padrão nos dois).
2. **API:** *New → Web Service*, apontando para o repositório, com **Docker**: Dockerfile `deploy/Dockerfile`, *Docker build target* `api`, contexto na raiz.
   Variáveis: `DATABASE_URL`, `PAGAMENTO_GATEWAY`, `ADMIN_*` (só na primeira vez). *Health check path:* `/api/saude`. Defina também `CONFIAR_PROXY=sim` (o Render fica na frente como proxy). **Não use o plano grátis**: ele "dorme" e perde webhooks de pagamento.
3. **Retaguarda/caixa e loja:** dois *Static Sites* (build `npm ci && npm run build -w @frutas/web`, pasta `apps/web/dist`; o mesmo para a loja).
   Em cada um, crie uma regra *Rewrite* `/api/*` → `https://SUA-API.onrender.com/api/*`, para continuar no mesmo domínio.
   Copie os cabeçalhos de segurança e de cache do `deploy/Caddyfile` para *Headers* do Render (`sw.js` e `index.html` com `no-cache`; `/assets/*` com cache longo).
   Na loja, defina `VITE_API_URL=https://SEU-DOMINIO-DA-LOJA` no build.
4. **Backup:** o Render faz backup diário nos planos pagos. Mesmo assim, rode o `backup.sh` em `MODO=local` de outra máquina uma vez por semana: assim existe uma cópia **fora** do provedor.

**Recomendação:** VPS se a cliente topar pagar em reais e você tiver tempo para cuidar do servidor (com este guia, ~1 h por mês). Render + Neon se a prioridade for zero manutenção.

---

## 13. Validar antes de subir (o que já foi testado em 12/11/2026)

- **Suíte da API num PostgreSQL 17 de verdade:** `npm run testar-postgres -w @frutas/api`.
  O script baixa o Postgres pelo pacote `embedded-postgres` (sem Docker), aplica as migrações (e confere que rodar de novo não aplica nada) e roda os testes.
  Cada arquivo de teste usa um banco próprio. Resultado: **167/167 testes passando** no Postgres 17.11.
- **Achado:** o banco **precisa ser UTF8**. No Windows, o `initdb` padrão cria WIN1252, e aí produto com emoji ou caractere raro dá erro 500.
  O container oficial e os gerenciados já usam UTF8; o `docker-compose.yml` força `--encoding=UTF8`.
- **Ponta a ponta local:** API em modo produção (`node --import tsx src/servidor.ts`, Postgres 17 embutido) + Caddy 2.11 com este `Caddyfile` servindo os builds.
  Conferidos: migrações e admin inicial, login, produto, compra, catálogo e pedido da loja pela `/api` dos dois domínios, rota interna sem token → 401, `simular-pagamento` → 403.
  Cabeçalhos conferidos: CSP, HSTS, `no-cache` em `/`, `/caixa`, `/sw.js` e `index.html`, cache de 1 ano em `/assets/*`, gzip.
- **Backup/restauração:** testados com `MODO=local` (`pg_dump`/`psql` 17.11): rotação simulada de 41 dias, recusa sem digitar `RESTAURAR`, recusa de arquivo corrompido, restauração que desfaz alterações posteriores. A API continuou funcionando depois da restauração.
- **Não testado (sem Docker nesta máquina):** o build das imagens, o `docker compose` de verdade (só a sintaxe YAML e o `caddy validate` foram conferidos), o certificado real do Let's Encrypt e o modo `docker` dos scripts de backup. **Na primeira subida, confira os passos 5 e 9 com calma.**

Teste local do Caddy (Windows/Linux, sem HTTPS): baixe o `caddy` e rode na raiz do projeto, com a API em 3461:

```bash
DOMINIO_SISTEMA=http://localhost:8461 DOMINIO_LOJA=http://127.0.0.1:8462 API_UPSTREAM=127.0.0.1:3461 \
RAIZ_SISTEMA=apps/web/dist RAIZ_LOJA=apps/loja/dist ACME_EMAIL=ti@exemplo.com.br \
caddy run --config deploy/Caddyfile --adapter caddyfile
```

---

## 14. Nota fiscal (NFC-e) — hoje em MODO DE TESTE

Sem nada configurado, a API sobe com `FISCAL_EMISSOR=teste`: o caixa e a retaguarda emitem **notas simuladas, SEM VALOR FISCAL** (chave fictícia, QR com o aviso, nada vai à SEFAZ). Checklist do que falta e perguntas para o contador: tela **Notas fiscais › Configuração fiscal** e doc 31.

**Segredos ficam só no servidor (nunca no banco nem no git):**

| Variável | Para quê |
|---|---|
| `FISCAL_EMISSOR` | `teste` (padrão). Valor desconhecido impede a API de subir. Provedor real só depois de implementado (`apps/api/src/fiscal/emissor.ts` e o esqueleto `provedorApi.ts`). |
| `FISCAL_CSC` | O **código** CSC gerado no site da SEFAZ-SP. O **identificador** do CSC (não é segredo) vai na tela Configuração fiscal. |
| `FISCAL_CERTIFICADO_ARQUIVO` / `FISCAL_CERTIFICADO_SENHA` | Caminho do certificado A1 (`.pfx`) **dentro do container** e a senha, se o provedor pedir o arquivo pelo nosso servidor. |
| `FISCAL_CERTIFICADO_NO_PROVEDOR` | `sim` quando o A1 foi enviado direto no painel do provedor (o mais comum com Focus NFe/PlugNotas/NFE.io). |
| `FISCAL_PROVEDOR_TOKEN` | Token da API do provedor (quando existir). |

O container da API é só leitura: o `.pfx` entra por volume **somente leitura**, ex. no `docker-compose.yml`, serviço `api`:
`volumes: ["./segredos/certificado-a1.pfx:/run/segredos/certificado-a1.pfx:ro"]` e `FISCAL_CERTIFICADO_ARQUIVO=/run/segredos/certificado-a1.pfx`
(`chmod 600` no arquivo; fora do git; incluir no backup cifrado, não no backup do banco).

Ordem para ligar de verdade: contador responde (CRT, IE, CSOSN/NCM/CFOP) → cadastrar na Configuração fiscal e nos produtos/categorias → contratar provedor e implementar o emissor → `FISCAL_EMISSOR=<provedor>` + segredos → ambiente **Homologação** e testar com o contador → **Produção** (ajustar "Próximo número" se preciso).
