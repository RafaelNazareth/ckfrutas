#!/usr/bin/env bash
# Restaura um backup gerado por backup.sh. APAGA os dados atuais do banco e põe os do arquivo no lugar.
#
#   /opt/frutas/deploy/restaurar.sh /var/backups/frutas/diario/frutas-2026-11-12_030001.dump
#
# O que faz, em ordem:
#   1. pede para digitar RESTAURAR (sem isso, nada acontece; SIM_TENHO_CERTEZA=1 pula, só para testes);
#   2. faz um backup avulso do estado ATUAL (etiqueta "antes-de-restaurar"), para dar para voltar atrás;
#   3. para a API (modo docker), para ninguém gravar no meio;
#   4. apaga o schema public e restaura o arquivo numa transação só (se der erro, nada muda);
#   5. sobe a API de novo (ela aplica as migrações que faltarem, se o backup for de uma versão anterior).
#
# Modos: iguais aos do backup.sh (MODO=docker padrão; MODO=local com DATABASE_URL).
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MODO="${MODO:-docker}"
COMPOSE_FILE="${COMPOSE_FILE:-$DIR/docker-compose.yml}"
ARQUIVO="${1:-}"

log() { echo "[$(date '+%F %T')] $*"; }
falha() { log "ERRO: $*" >&2; exit 1; }

[ -n "$ARQUIVO" ] || falha "uso: $0 <arquivo .dump>"
[ -f "$ARQUIVO" ] || falha "arquivo não encontrado: $ARQUIVO"

case "$MODO" in
  docker) dc() { docker compose -f "$COMPOSE_FILE" "$@"; }
          dc exec -T postgres pg_restore --list < "$ARQUIVO" > /dev/null || falha "arquivo não é um backup válido" ;;
  local)  [ -n "${DATABASE_URL:-}" ] || falha "MODO=local precisa de DATABASE_URL"
          pg_restore --list "$ARQUIVO" > /dev/null || falha "arquivo não é um backup válido" ;;
  *)      falha "MODO desconhecido: $MODO" ;;
esac

echo
echo "  ATENÇÃO: todos os dados ATUAIS do banco serão substituídos pelos do arquivo:"
echo "    $ARQUIVO ($(du -h "$ARQUIVO" | cut -f1), de $(date -r "$ARQUIVO" '+%d/%m/%Y %H:%M'))"
echo "  Vendas, fiado e pedidos lançados DEPOIS desse backup serão perdidos"
echo "  (um backup do estado atual é feito antes, em avulso/)."
echo
if [ "${SIM_TENHO_CERTEZA:-}" != 1 ]; then
  read -r -p "  Para continuar, digite RESTAURAR: " resposta
  [ "$resposta" = RESTAURAR ] || falha "cancelado"
fi

log "backup do estado atual antes de restaurar"
MODO="$MODO" COMPOSE_FILE="$COMPOSE_FILE" bash "$DIR/backup.sh" antes-de-restaurar

LIMPAR='SET client_min_messages = warning; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;'
case "$MODO" in
  docker)
    log "parando a API"
    dc stop api
    log "restaurando"
    # Uma transação só: o DROP SCHEMA vai junto; se algo falhar, o banco fica como estava.
    { echo "BEGIN; $LIMPAR"; dc exec -T postgres pg_restore --file=- --no-owner --no-privileges < "$ARQUIVO"; echo "COMMIT;"; } |
      dc exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > /dev/null
    log "subindo a API"
    dc start api
    ;;
  local)
    log "restaurando (pare a API antes, se ela estiver rodando)"
    { echo "BEGIN; $LIMPAR"; pg_restore --file=- --no-owner --no-privileges "$ARQUIVO"; echo "COMMIT;"; } |
      psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q > /dev/null
    ;;
esac
log "restaurado. Confira: entre no sistema e veja as últimas vendas e o fiado."
