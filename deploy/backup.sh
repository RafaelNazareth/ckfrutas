#!/usr/bin/env bash
# Backup do banco do Sistema Frutas (pg_dump no formato "custom", já compactado).
#
# Uso (no servidor, como root ou usuário do grupo docker):
#   /opt/frutas/deploy/backup.sh               # backup diário + rotação
#   /opt/frutas/deploy/backup.sh antes-update  # backup avulso com etiqueta (não entra na rotação)
#
# Rotação: 7 diários + 4 semanais (domingo) + 6 mensais (dia 1). Os semanais/mensais são CÓPIAS do diário do dia.
#
# Modos (variável MODO):
#   docker (padrão) → roda o pg_dump DENTRO do container "postgres" do docker-compose (usuário/banco do .env do container).
#   local           → usa pg_dump/pg_restore do PATH com DATABASE_URL (Postgres gerenciado: Render, Neon…, ou teste).
#                      A versão do pg_dump precisa ser >= à do servidor.
#
# Outras variáveis (todas opcionais):
#   PASTA_BACKUP   pasta dos arquivos (padrão /var/backups/frutas)
#   COMPOSE_FILE   docker-compose.yml (padrão: o desta pasta)
#   HOJE           AAAA-MM-DD, só para testar a rotação
#   RCLONE_DESTINO cópia externa, ex.: "b2:frutas-backup" ou "s3:meu-bucket/frutas" (ver o fim do arquivo)
set -euo pipefail
umask 077 # backup tem dados de clientes (LGPD): só o dono lê

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MODO="${MODO:-docker}"
PASTA_BACKUP="${PASTA_BACKUP:-/var/backups/frutas}"
COMPOSE_FILE="${COMPOSE_FILE:-$DIR/docker-compose.yml}"
HOJE="${HOJE:-$(date +%F)}"
ETIQUETA="${1:-}"

log() { echo "[$(date '+%F %T')] $*"; }
falha() { log "ERRO: $*" >&2; exit 1; }

dump() { # escreve o dump na saída padrão
  case "$MODO" in
    docker) docker compose -f "$COMPOSE_FILE" exec -T postgres \
              sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --compress=6 --no-owner' ;;
    local)  [ -n "${DATABASE_URL:-}" ] || falha "MODO=local precisa de DATABASE_URL"
            pg_dump "$DATABASE_URL" --format=custom --compress=6 --no-owner ;;
    *)      falha "MODO desconhecido: $MODO (use docker ou local)" ;;
  esac
}

conferir() { # lê o arquivo de volta: se o pg_restore não entende o índice, o backup não presta
  case "$MODO" in
    docker) docker compose -f "$COMPOSE_FILE" exec -T postgres pg_restore --list < "$1" > /dev/null ;;
    local)  pg_restore --list "$1" > /dev/null ;;
  esac
}

rodar() { # rodar <pasta> <quantos manter>
  local pasta="$1" manter="$2"
  # Os nomes começam pela data, então ordem alfabética = ordem cronológica.
  find "$pasta" -maxdepth 1 -name 'frutas-*.dump' -printf '%f\n' | sort -r | tail -n +"$((manter + 1))" |
    while read -r velho; do rm -f -- "$pasta/$velho"; log "apagado (rotação): $pasta/$velho"; done
}

mkdir -p "$PASTA_BACKUP"/{diario,semanal,mensal,avulso}
if [ -n "$ETIQUETA" ]; then
  [[ "$ETIQUETA" =~ ^[a-zA-Z0-9_-]+$ ]] || falha "etiqueta só com letras, números, - e _"
  destino="$PASTA_BACKUP/avulso/frutas-${HOJE}_$(date +%H%M%S)-$ETIQUETA.dump"
else
  destino="$PASTA_BACKUP/diario/frutas-${HOJE}_$(date +%H%M%S).dump"
fi
temporario="$destino.parcial"
trap 'rm -f -- "$temporario"' EXIT

log "gerando $destino (modo $MODO)"
dump > "$temporario"
[ -s "$temporario" ] || falha "dump vazio"
conferir "$temporario" || falha "o arquivo gerado não passou na conferência (pg_restore --list)"
mv -- "$temporario" "$destino"
log "ok: $(du -h "$destino" | cut -f1)"

if [ -z "$ETIQUETA" ]; then
  # date -d: GNU date (Linux). Domingo = 7.
  [ "$(date -d "$HOJE" +%u)" = 7 ] && cp -- "$destino" "$PASTA_BACKUP/semanal/" && log "cópia semanal"
  [ "$(date -d "$HOJE" +%d)" = 01 ] && cp -- "$destino" "$PASTA_BACKUP/mensal/" && log "cópia mensal"
  rodar "$PASTA_BACKUP/diario" 7
  rodar "$PASTA_BACKUP/semanal" 4
  rodar "$PASTA_BACKUP/mensal" 6
fi

# ---------- cópia para fora do servidor (RECOMENDADO) ----------
# Backup só no mesmo VPS some junto com o VPS. Configure uma vez o rclone (https://rclone.org/docs/):
#   apt install rclone && rclone config     # ex.: Backblaze B2, Cloudflare R2, Amazon S3, Google Drive
# e defina RCLONE_DESTINO no timer/cron. O "copy" não apaga nada lá fora; use regra de ciclo de vida do bucket
# (ex.: apagar após 90 dias) para controlar o custo.
if [ -n "${RCLONE_DESTINO:-}" ]; then
  log "copiando para $RCLONE_DESTINO"
  rclone copy "$PASTA_BACKUP" "$RCLONE_DESTINO" --include 'frutas-*.dump' || falha "rclone falhou (o backup local está ok)"
fi
log "fim"
