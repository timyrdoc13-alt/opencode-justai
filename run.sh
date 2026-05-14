#!/bin/bash
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${ENV_FILE:-${DIR}/.env}"
if [[ ! -f "${ENV_FILE}" ]]; then
  echo "Создайте файл ${ENV_FILE} (см. jay-bridge.env.example)." >&2
  exit 1
fi
set -a
# shellcheck source=/dev/null
source "${ENV_FILE}"
set +a
NODE_BIN="/usr/local/bin/node"
if [[ -x "/opt/homebrew/bin/node" ]]; then NODE_BIN="/opt/homebrew/bin/node"; fi
exec "${NODE_BIN}" "${DIR}/server.mjs"
