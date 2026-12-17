#!/usr/bin/env sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"
docker compose --project-directory "$ROOT" -f "$ROOT/config/docker/compose.yaml" stop
printf 'pi-漫剧 is stopped. Project data and the encryption key were kept.\n'
