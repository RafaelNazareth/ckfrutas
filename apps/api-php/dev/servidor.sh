#!/usr/bin/env bash
# Sobe a API PHP local (porta 8090) com a configuração de desenvolvimento/teste (MariaDB portátil na 3307).
# Uso: bash apps/api-php/dev/servidor.sh [porta]
cd "$(dirname "$0")/.."
export FRUTAS_CONFIG="$(pwd)/config.dev.php"
exec php -c dev/php-dev.ini -S 127.0.0.1:"${1:-8090}" publico/index.php
