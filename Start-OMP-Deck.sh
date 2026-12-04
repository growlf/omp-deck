#!/usr/bin/env bash
# Launcher for the omp-deck dev stack (docker) — sibling of Start-OMP-Deck.cmd
# (Windows). Starts the dev stack, opens the deck in the browser, or manages
# the running stack.
#
# Dev loads the REAL KB and skills library (read-only, mounted by the dev
# compose overlay from .env's host paths) but keeps its own isolated state:
# ./.deck-dev/{data,agent,workspace} are dev-owned and never touch prod's.
# See docker-compose.dev.yml.
#
# Single-file mounts (agent.db + WAL/SHM, models.yml, config.yml, omp-native.js,
# marketplaces.json) must EXIST on the host before `docker compose up`, or
# Docker creates a directory in their place and the SDK fails with a
# confusing error. The launcher pre-touches the dev-owned files (safe: zero-byte
# agent.db initializes a valid empty SQLite store), seeds the dev agent.db once
# from the prod store on first boot, and fails loudly with instructions if a
# prod single-file mount is missing — we never create prod config files.
# No .env sourcing — docker compose reads the gitignored .env itself.
set -euo pipefail

cd "$(dirname "$0")"

COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.dev.yml)
# Dev is plain HTTP (OMP_DECK_DEV=1) — no ssl/ dir is read, the page is
# http://, and the browser opens a ws:// connection to the server port.
DECK_URL="http://127.0.0.1:5174"

# Parse args: subcommand (default: start).
CMD="start"
for arg in "$@"; do
  case "$arg" in
    start|stop|status|logs|foreground) CMD="$arg" ;;
  esac
done

ensure_dev_dirs() {
  mkdir -p ./.deck-dev/data ./.deck-dev/agent ./.deck-dev/workspace
  # The container runs as uid 1000; if the host dir belongs to a different
  # uid, it cannot write. Fix ownership when we can, else say so.
  if [ "$(id -u)" -eq 0 ]; then
    chown -R 1000:1000 ./.deck-dev 2>/dev/null || true
  elif [ "$(id -u)" -ne 1000 ]; then
    echo "  note: ./.deck-dev is owned by uid $(id -u); if the container (uid 1000)"
    echo "        cannot write, run: chown -R 1000:1000 ./.deck-dev"
  fi

  # Stale ./.deck-dev/kb from the pre-rewrite seeding flow is not mounted
  # anymore (dev now reads the REAL ./kb read-only). Never delete it — warn.
  if [ -d ./.deck-dev/kb ]; then
    echo "  note: stale ./.deck-dev/kb is not used by the dev stack anymore —"
    echo "        remove it by hand (rm -rf ./.deck-dev/kb) once you've confirmed"
    echo "        nothing from your old seeded copy lives there."
  fi

  # Single-file mounts — pre-touch the dev-owned agent.db family (zero-byte
  # SQLite file is a valid empty store; the SDK migrates it on first boot).
  touch ./.deck-dev/agent/agent.db ./.deck-dev/agent/agent.db-shm ./.deck-dev/agent/agent.db-wal

  # Seed the dev agent.db once from the prod store (if the prod file exists) —
  # dev gets the same credentials on first boot, never re-seeded afterwards.
  local prod_db="./agent/agent.db"
  local dev_db="./.deck-dev/agent/agent.db"
  if [ -s "$prod_db" ] && [ ! -s "$dev_db" ]; then
    cp -f "$prod_db" "$dev_db" 2>/dev/null || true
    [ -f ./agent/agent.db-shm ] && cp -f ./agent/agent.db-shm ./.deck-dev/agent/agent.db-shm 2>/dev/null || true
    [ -f ./agent/agent.db-wal ] && cp -f ./agent/agent.db-wal ./.deck-dev/agent/agent.db-wal 2>/dev/null || true
    echo "  seeded dev agent.db from prod store (one-time; never re-seeded)."
  fi

  # Prod single-file mounts must exist — NEVER create them (they carry real
  # provider config). Fail loudly with instructions if any is missing.
  local missing=()
  for f in ./agent/models.yml ./agent/config.yml ./agent/omp-native.js ./plugins/marketplaces.json; do
    [ -f "$f" ] || missing+=("$f")
  done
  if [ "${#missing[@]}" -gt 0 ]; then
    echo "ERROR: missing prod single-file mount(s) — the dev stack mounts these read-only:"
    printf '  - %s
' "${missing[@]}"
    echo "Create them (or point the matching OMP_DECK_*_HOST var in .env at existing files):"
    echo "  ./agent/models.yml          → OMP_DECK_MODELS_YML_HOST=…"
    echo "  ./agent/config.yml          → OMP_DECK_CONFIG_YML_HOST=…"
    echo "  ./agent/omp-native.js       → OMP_DECK_EXTENSION_HOST=…"
    echo "  ./plugins/marketplaces.json → OMP_DECK_MARKETPLACES_HOST=…"
    echo "The launcher never creates prod config files."
    exit 1
  fi
}

case "$CMD" in
  start)
    ensure_dev_dirs
    "${COMPOSE[@]}" up -d --build
    echo "omp-deck dev stack started."
    echo "  Web:  $DECK_URL (dev server on 127.0.0.1:8789)"
    echo "  Logs: ${COMPOSE[*]} logs -f omp-deck"
    sleep 4
    if command -v open >/dev/null 2>&1; then open "$DECK_URL"
    elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$DECK_URL"
    else echo "Open $DECK_URL in your browser."
    fi
    ;;
  stop)
    "${COMPOSE[@]}" down
    echo "omp-deck dev stack stopped"
    ;;
  status)
    "${COMPOSE[@]}" ps
    ;;
  logs)
    "${COMPOSE[@]}" logs -f omp-deck
    ;;
  foreground)
    # Foreground dev loop: Ctrl+C stops the stack.
    ensure_dev_dirs
    exec "${COMPOSE[@]}" up --build
    ;;
  *)
    cat <<'USAGE'
Usage: Start-OMP-Deck.sh [start|stop|status|logs|foreground]

  start      ensure dev state dirs + start the dev stack, detached (default)
  stop       stop and remove the stack (compose down)
  status     show stack status (compose ps)
  logs       stream the dev container logs
  foreground run the dev stack in the foreground (Ctrl+C stops)

Dev mounts (see docker-compose.dev.yml):
  REAL KB and skills library — read-only, from .env's host paths
  ./.deck-dev/data + ./.deck-dev/agent + ./.deck-dev/workspace — isolated,
  dev-owned managed state + workspace (prod's ./data, ./agent, ./workspace untouched)

Prod defaults (env-overridable via .env):
  OMP_DECK_KB_HOST    default ./kb
  OMP_DECK_SKILLS_HOST default ./skills
  OMP_DECK_DATA       default ./data (dev stack uses ./.deck-dev/data instead)
  OMP_DECK_AGENT_DB_HOST default ./agent/agent.db (dev stack uses ./.deck-dev/agent/agent.db, seeded once from prod)
  OMP_DECK_WORKSPACE default ./workspace (dev stack uses ./.deck-dev/workspace instead)
  OMP_DECK_MODELS_YML_HOST / OMP_DECK_CONFIG_YML_HOST / OMP_DECK_EXTENSION_HOST / OMP_DECK_MARKETPLACES_HOST
    default ./agent/{models.yml,config.yml,omp-native.js} and ./plugins/marketplaces.json (mounted read-only)

The dev service runs only in the docker stack; the launcher starts nothing on
the host. Web: http://127.0.0.1:5174 (dev server on 127.0.0.1:8789).
USAGE
    exit 1
    ;;
esac
