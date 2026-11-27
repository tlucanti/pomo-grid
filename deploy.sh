#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

case "${1:-}" in
  ""|--check) ;;
  *) printf 'Usage: %s [--check]\n' "$0" >&2; exit 2 ;;
esac

if ! docker compose version >/dev/null 2>&1; then
  printf 'Docker with the Compose plugin is required.\n' >&2
  exit 1
fi

export POMO_UID="$(id -u)" POMO_GID="$(id -g)"
docker compose -f compose.yaml config --quiet

if [[ "${1:-}" == "--check" ]]; then
  printf 'Compose configuration is valid.\n'
  exit 0
fi

mkdir -p -m 700 -- .data
docker compose -f compose.yaml up --build --detach --wait --wait-timeout 120
docker compose -f compose.yaml ps
