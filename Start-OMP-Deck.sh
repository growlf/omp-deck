#!/usr/bin/env bash
# Launcher for the omp-deck dev stack (docker) — sibling of Start-OMP-Deck.cmd
# (Windows). Starts the dev stack, opens the deck in the browser, or manages
# the running stack.
#
# Dev loads the REAL KB and skills library (read-only, mounted by the dev
# compose overlay from .env's host paths) but keeps its own isolated state:
# ./.deck-dev/{data,agent} are dev-owned and never touch prod's. See
# docker-compose.dev.yml. No seeding, no .env sourcing — docker compose
# reads the gitignored .env itself for interpolation.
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
  OMP_DECK_AGENT_HOST default ./agent (dev stack uses ./.deck-dev/agent)
  OMP_DECK_WORKSPACE default ./workspace (dev stack uses ./.deck-dev/workspace instead)

The dev service runs only in the docker stack; the launcher starts nothing on
the host. Web: http://127.0.0.1:5174 (dev server on 127.0.0.1:8789).
USAGE
    exit 1
    ;;
esac
