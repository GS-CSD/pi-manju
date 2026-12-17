#!/usr/bin/env sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"

if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  echo "Install Docker Desktop or Docker Engine with the Compose plugin, then run this script again." >&2
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  echo "Docker is installed but its engine is not running. Start Docker and retry." >&2
  exit 1
fi
if ! command -v openssl >/dev/null 2>&1; then
  echo "OpenSSL is required to create the local encryption key." >&2
  exit 1
fi

mkdir -p data .secrets logs
chmod 700 data .secrets logs
if [ ! -s .secrets/master.key ]; then
  if [ -s data/credentials.encrypted.json ]; then
    echo "Encrypted provider credentials exist but .secrets/master.key is missing. Restore the original key from backup before starting." >&2
    exit 1
  fi
  openssl rand -hex 32 > .secrets/master.key
  chmod 600 .secrets/master.key
fi
export JARVIS_UID=$(id -u)
export JARVIS_GID=$(id -g)
export HOST_PORT=${HOST_PORT:-${PORT:-60219}}
docker compose --project-directory "$ROOT" -f "$ROOT/config/docker/compose.yaml" up --build -d
printf '\npi-漫剧 is starting at http://127.0.0.1:%s/\n' "$HOST_PORT"
printf 'Check startup with: docker compose --project-directory . -f config/docker/compose.yaml ps\n'
