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
if ! command -v curl >/dev/null 2>&1; then
  echo "curl is required to verify the local Studio health endpoint after startup." >&2
  exit 1
fi

mkdir -p data/home .secrets logs
chmod 700 data data/home .secrets logs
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

HEALTH_URL="http://127.0.0.1:${HOST_PORT}/health"
HEALTH_BODY_FILE=$(mktemp)
trap 'rm -f "$HEALTH_BODY_FILE"' EXIT HUP INT TERM
HEALTH_STATUS=""
HEALTH_MESSAGE=""
attempt=1
while [ "$attempt" -le 30 ]; do
  HEALTH_STATUS=$(curl --silent --show-error --output "$HEALTH_BODY_FILE" --write-out '%{http_code}' --max-time 5 "$HEALTH_URL" 2>/dev/null || true)
  if [ "$HEALTH_STATUS" = "200" ]; then
    HEALTH_BODY=$(tr -d '\r\n\t ' < "$HEALTH_BODY_FILE")
    case "$HEALTH_BODY" in
      *'"ok":true'*'"mode":"studio"'*'"studioBridge":true'*|*'"ok":true'*'"studioBridge":true'*'"mode":"studio"'*|*'"mode":"studio"'*'"ok":true'*'"studioBridge":true'*|*'"mode":"studio"'*'"studioBridge":true'*'"ok":true'*|*'"studioBridge":true'*'"ok":true'*'"mode":"studio"'*|*'"studioBridge":true'*'"mode":"studio"'*'"ok":true'*)
        printf '\npi-漫剧 is ready at http://127.0.0.1:%s/\n' "$HOST_PORT"
        exit 0
        ;;
    esac
  elif [ "$HEALTH_STATUS" = "503" ]; then
    HEALTH_MESSAGE=$(sed -n 's/.*"message"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$HEALTH_BODY_FILE" | head -n 1)
  fi
  attempt=$((attempt + 1))
  sleep 2
done

printf '\nStudio startup verification failed: %s did not return ok:true, mode:studio, studioBridge:true.\n' "$HEALTH_URL" >&2
if [ "$HEALTH_STATUS" = "503" ] && [ -n "$HEALTH_MESSAGE" ]; then
  printf '宿主 /health 返回 503：%s\n' "$HEALTH_MESSAGE" >&2
fi
printf 'Inspect container state with: docker compose --project-directory "%s" -f "%s/config/docker/compose.yaml" ps\n' "$ROOT" "$ROOT" >&2
printf 'Inspect startup logs with: docker compose --project-directory "%s" -f "%s/config/docker/compose.yaml" logs --tail=200 pi-manju\n' "$ROOT" "$ROOT" >&2
exit 1
