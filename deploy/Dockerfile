# Sistema Frutas — imagens de produção. Rodar a partir da RAIZ do projeto (o contexto é o monorepo inteiro):
#   docker compose -f deploy/docker-compose.yml build
# Alvos:
#   api  → a API (Fastify) rodando como usuário sem privilégios, com healthcheck em /api/saude
#   web  → Caddy com os builds estáticos da retaguarda/caixa (apps/web) e da loja (apps/loja)

ARG NODE_VERSION=24
ARG CADDY_VERSION=2.11

# ---------- 1. dependências (todas, inclusive as de build) ----------
FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /app
# Só os package.json primeiro: o "npm ci" fica em cache enquanto as dependências não mudarem.
COPY package.json package-lock.json ./
COPY packages/dominio/package.json packages/dominio/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/loja/package.json apps/loja/
# --ignore-scripts: nenhuma dependência do projeto precisa de script de instalação (pg é JS puro).
# Sem isso o embedded-postgres (só para testes) baixaria binários à toa.
RUN npm ci --ignore-scripts --no-audit --no-fund

# ---------- 2. builds estáticos (web + loja) ----------
FROM deps AS build-front
# Endereço público da API para a loja. Mesmo domínio da loja (o Caddy repassa /api), então sem CORS.
# Vazio = loja em modo DEMONSTRAÇÃO (catálogo de exemplo); ver docs/analise/21 e docs/DEPLOY.md.
ARG VITE_API_URL=""
# Endereço do site da loja, usado na mensagem pronta do "Avise-me" na retaguarda. Vazio = deduzido (sistema.X → X).
ARG VITE_SITE_URL=""
COPY tsconfig.base.json ./
COPY packages/dominio packages/dominio
COPY apps/web apps/web
COPY apps/loja apps/loja
RUN VITE_SITE_URL="${VITE_SITE_URL}" npm run build -w @frutas/web \
 && VITE_API_URL="${VITE_API_URL}" npm run build -w @frutas/loja

# ---------- 3. dependências de produção da API ----------
FROM node:${NODE_VERSION}-bookworm-slim AS deps-prod
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/dominio/package.json packages/dominio/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/loja/package.json apps/loja/
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

# ---------- 4. imagem final da API ----------
FROM node:${NODE_VERSION}-bookworm-slim AS api
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3333 \
    TZ=America/Sao_Paulo
WORKDIR /app
COPY --from=deps-prod --chown=root:root /app/node_modules node_modules
COPY --chown=root:root package.json tsconfig.base.json ./
COPY --chown=root:root packages/dominio packages/dominio
COPY --chown=root:root apps/api/package.json apps/api/tsconfig.json apps/api/
COPY --chown=root:root apps/api/src apps/api/src
COPY --chown=root:root apps/api/migracoes apps/api/migracoes
# Os arquivos ficam do root (só leitura para a API); o processo roda como "node" (uid 1000), sem privilégios.
USER node
WORKDIR /app/apps/api
EXPOSE 3333
# O "node" sem npm na frente recebe o SIGTERM direto (desligamento gracioso em src/servidor.ts).
# tsx transforma o TypeScript ao carregar (o Node puro não aceita "readonly" em construtor, usado em src/http.ts).
CMD ["node", "--import", "tsx", "src/servidor.ts"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3333)+'/api/saude').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

# ---------- 5. Caddy com os sites ----------
FROM caddy:${CADDY_VERSION} AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build-front /app/apps/web/dist /srv/sistema
COPY --from=build-front /app/apps/loja/dist /srv/loja
