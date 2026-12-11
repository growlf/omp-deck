#!/usr/bin/env bash
# Start-OMP-Deck.sh — manage the omp-deck stack.
#
# Dev (default): source mounts + host-only KB, skills, agents, commands and
# read-only prod-store mirrors (models.yml, config.yml, omp-native.js,
# marketplaces.json). State lives in ./.deck-dev/{data,agent,workspace} (or the
# OMP_DECK_DEV_* paths from .env). agent.db: dev-owned, seeded once from the
# prod store on first boot (never re-seeded).
#
# Prod (`start prod`): whole-dir RO base for the agent config dir (.env-
# resolved; default ./agent) + RW overlays for skills/agents/commands/
# sessions/blobs/agent.db (+shm/wal), RW data/workspace/kb/plugins/
# marketplaces and RW Projects/Documents/Downloads/Pictures trees. Every mount source is env-configurable via
# .env — see .env.example. Prod binds 127.0.0.1 by default (OMP_DECK_HOST in
# .env overrides); set OMP_DECK_AUTH_PASSWORD to enable the shared-password
# gate (/login), or front it with a proxy that enforces auth.
#
# The .env file (gitignored) is read for host-path resolution ONLY, never
# executed. Compose reads the same .env itself. Missing files/dirs fail fast
# with instructions — prod config files are never auto-created.
#
# Args: start | start prod | start dev | stop | status | logs | foreground | check
#   start [dev|prod]  ensure dirs + touch empty sidecar files (zero-byte),
#                     seed the dev agent.db once, then:
#                     docker compose up -d --build
#   foreground        same as `start dev`, foreground (Ctrl+C to stop)
#   stop              docker compose down
#   status            container status
#   logs              tail server log
#   check             read-only preflight for BOTH stacks — resolves every
#                     mount source from .env, prints ok/FAIL/!! per path,
#                     never writes anything, exit 1 on any failure

set -euo pipefail

cd "$(dirname "$0")"

COMPOSE_DEV=(docker compose -f docker-compose.yml -f docker-compose.dev.yml)
COMPOSE_PROD=(docker compose -f docker-compose.yml)
DECK_URL="http://127.0.0.1:5174"

# ── .env parsing (resolution only — never execute the file) ────────────────
# First match wins; an exported shell variable always wins (docker compose's
# precedence). Values are never evaluated as shell — they are used as plain
# paths. Quoted ("…"/'…') values are unwrapped; surrounding whitespace is
# trimmed. This is resolution for the launcher's own preflight only — compose
# does its own full .env parsing.
env_var() {
  local key="$1" default="${2:-}"
  local from_env="${!key:-}"
  if [ -n "$from_env" ]; then
    printf '%s' "$from_env"
    return
  fi
  if [ -f .env ]; then
    local line
    line="$(grep -E "^[[:space:]]*${key}[[:space:]]*=" .env 2>/dev/null | head -1)" || true
    if [ -n "$line" ]; then
      local val="${line#*=}"
      val="${val%$'\r'}"
      val="${val%$'\n'}"
      # trim surrounding whitespace
      val="${val#"${val%%[![:space:]]*}"}"
      val="${val%"${val##*[![:space:]]}"}"
      # unwrap one pair of quotes
      if [[ "$val" == \"*\" ]] && [[ "$val" == *\" ]] && [ "${#val}" -ge 2 ]; then
        val="${val#\"}"
        val="${val%\"}"
      elif [[ "$val" == \'*\' ]] && [[ "$val" == *\' ]] && [ "${#val}" -ge 2 ]; then
        val="${val#\'}"
        val="${val%\'}"
      fi
      printf '%s' "$val"
      return
    fi
  fi
  printf '%s' "$default"
}

# ── preflight helpers ──────────────────────────────────────────────────────
declare -a FAILURES=()
declare -a WARNINGS=()

pass()  { printf '  ok    %-34s %s\n' "$1" "$2"; }
warn()  { WARNINGS+=("$1"); printf '  warn  %-34s %s\n' "$1" "$2"; }
fail()  { FAILURES+=("$1"); printf '  FAIL  %-34s %s\n' "$1" "$2"; }
noteline() { printf '  note  %s\n' "$1"; }

ensure_dir() { # path label hint
  local path="$1" label="$2" hint="$3"
  if [ -d "$path" ]; then
    pass "$label" "$path"
  else
    fail "$label" "$path is not a directory — $hint"
  fi
}

ensure_file() { # path label hint
  local path="$1" label="$2" hint="$3"
  if [ -f "$path" ]; then
    pass "$label" "$path"
  else
    fail "$label" "$path is not a file — $hint"
  fi
}

summary() {
  local label="$1"
  if [ "${#FAILURES[@]}" -gt 0 ]; then
    echo
    echo "$label — ${#FAILURES[@]} problem(s), ${#WARNINGS[@]} warning(s):"
    printf '  - %s\n' "${FAILURES[@]}"
    if [ "${#WARNINGS[@]}" -gt 0 ]; then
      printf '  - (warn) %s\n' "${WARNINGS[@]}"
    fi
    return 1
  elif [ "${#WARNINGS[@]}" -gt 0 ]; then
    echo
    echo "$label — ok (${#WARNINGS[@]} warning(s), safe to start):"
    printf '  - (warn) %s\n' "${WARNINGS[@]}"
    return 0
  fi
  echo
  echo "$label — ok"
  return 0
}

# Zero-byte shm/wal files are valid: SQLite creates and manages them on open
# (and deletes them on a clean close). Only touch when the db exists and the
# sidecars are absent — never overwrite a non-empty sidecar.
touch_sidecars() { # db_path
  local db="$1"
  [ -f "$db" ] || return 0
  for suffix in -shm -wal; do
    local sidecar="$db$suffix"
    if [ ! -f "$sidecar" ]; then
      if touch "$sidecar" 2>/dev/null; then
        noteline "touched empty $sidecar (zero-byte, SQLite-managed)"
      else
        warn "could not touch $sidecar (permissions?) — check ownership of $db"
      fi
    fi
  done
}

# ── .env-resolved mount sources ────────────────────────────────────────────
# Defaults mirror the compose files exactly; keep them in sync.
agent_dir="$(env_var OMP_DECK_AGENT_DIR_HOST ./agent)"
skills_path="$(env_var OMP_DECK_SKILLS_HOST ./skills)"
agents_path="$(env_var OMP_DECK_AGENTS_HOST ./agent/agents)"
commands_path="$(env_var OMP_DECK_COMMANDS_HOST ./agent/commands)"
sessions_path="$(env_var OMP_DECK_SESSIONS_HOST ./agent/sessions)"
blobs_path="$(env_var OMP_DECK_BLOBS_HOST ./agent/blobs)"
db_path="$(env_var OMP_DECK_AGENT_DB_HOST ./agent/agent.db)"
models_yml="$(env_var OMP_DECK_MODELS_YML_HOST ./agent/models.yml)"
config_yml="$(env_var OMP_DECK_CONFIG_YML_HOST ./agent/config.yml)"
extension_host="$(env_var OMP_DECK_EXTENSION_HOST ./agent/omp-native.js)"
plugins_path="$(env_var OMP_DECK_PLUGINS_HOST ./plugins)"
marketplaces="$(env_var OMP_DECK_MARKETPLACES_HOST ./plugins/marketplaces.json)"
kb_path="$(env_var OMP_DECK_KB_HOST ./kb)"
data_path="$(env_var OMP_DECK_DATA ./data)"
workspace_path="$(env_var OMP_DECK_WORKSPACE ./workspace)"
projects_path="$(env_var OMP_DECK_PROJECTS_BASE_DIR ./Projects)"
docs_path="$(env_var OMP_DECK_DOCS_HOST ./Documents)"
downloads_path="$(env_var OMP_DECK_DOWNLOADS_HOST ./Downloads)"
pictures_path="$(env_var OMP_DECK_PICTURES_HOST ./Pictures)"
ssl_path="$(env_var OMP_DECK_SSL_DIR_HOST ./apps/web/ssl)"
dev_data="$(env_var OMP_DECK_DEV_DATA_DIR ./.deck-dev/data)"
dev_workspace="$(env_var OMP_DECK_DEV_WORKSPACE ./.deck-dev/workspace)"
dev_agent="$(env_var OMP_DECK_DEV_AGENT_DIR ./.deck-dev/agent)"
dev_db="$dev_agent/agent.db"

# ── prod preflight ─────────────────────────────────────────────────────────
preflight_prod() {
  echo
  echo "prod (docker-compose.yml) — .env resolved"
  echo "  agent dir (whole RO base)     $agent_dir"
  # whole agent config dir — read-only base
  if [ -d "$agent_dir" ]; then
    pass "agent dir (RO base)" "$agent_dir"
  else
    fail "agent dir (RO base)" "$agent_dir is not a directory — set OMP_DECK_AGENT_DIR_HOST in .env"
  fi

  # RW overlays
  ensure_dir "$skills_path" "skills (RW)" "set OMP_DECK_SKILLS_HOST"
  ensure_dir "$agents_path" "agents (RW)" "set OMP_DECK_AGENTS_HOST"
  ensure_dir "$commands_path" "commands (RW)" "set OMP_DECK_COMMANDS_HOST"
  ensure_dir "$sessions_path" "sessions (RW)" "set OMP_DECK_SESSIONS_HOST"
  ensure_dir "$blobs_path" "blobs (RW)" "set OMP_DECK_BLOBS_HOST"

  # agent.db family (RW; sidecars are touched empty if missing)
  ensure_file "$db_path" "agent.db (RW)" "set OMP_DECK_AGENT_DB_HOST — prod config is never auto-created"
  if [ -f "$db_path" ]; then
    for suffix in -shm -wal; do
      local sidecar="$db_path$suffix"
      if [ -f "$sidecar" ]; then
        pass "agent.db$suffix (RW)" "$sidecar"
      else
        warn "agent.db$suffix missing — start touches an empty file (prod config never created)" "$sidecar"
      fi
    done
  fi

  # RO files + dirs
  ensure_file "$models_yml" "models.yml (RO)" "set OMP_DECK_MODELS_YML_HOST"
  ensure_file "$config_yml" "config.yml (RO)" "set OMP_DECK_CONFIG_YML_HOST"
  ensure_file "$extension_host" "omp-native.js (RO)" "set OMP_DECK_EXTENSION_HOST"
  ensure_dir "$plugins_path" "plugins (RW)" "set OMP_DECK_PLUGINS_HOST"
  ensure_file "$marketplaces" "marketplaces.json (RW)" "set OMP_DECK_MARKETPLACES_HOST"
  ensure_dir "$kb_path" "kb (RW)" "set OMP_DECK_KB_HOST"
  ensure_dir "$ssl_path" "ssl (RO)" "set OMP_DECK_SSL_DIR_HOST — self-signed CA lives here"

  # managed state — mkdir -p'd on start, reported here so a fresh clone fails
  # loudly rather than silently mounting a missing dir
  if [ -d "$data_path" ]; then pass "managed data dir (RW)" "$data_path"; else warn "data dir missing — start creates it ($data_path)" "managed state"; fi
  if [ -d "$workspace_path" ]; then pass "workspace (RW)" "$workspace_path"; else warn "workspace missing — start creates it ($workspace_path)" "managed state"; fi

  # RW trees
  ensure_dir "$projects_path" "Projects (RW)" "set OMP_DECK_PROJECTS_BASE_DIR"
  ensure_dir "$docs_path" "Documents (RW)" "set OMP_DECK_DOCS_HOST"
  ensure_dir "$downloads_path" "Downloads (RW)" "set OMP_DECK_DOWNLOADS_HOST"
  ensure_dir "$pictures_path" "Pictures (RW)" "set OMP_DECK_PICTURES_HOST"

  summary "prod"
}

# ── dev preflight ─────────────────────────────────────────────────────────
preflight_dev() {
  echo
  echo "dev (docker-compose.dev.yml) — .env resolved"
  echo "  dev-owned state (isolated)  $dev_data / $dev_workspace / $dev_agent"

  # source mounts (repo-relative)
  for f in package.json bun.lock tsconfig.base.json; do
    if [ -f "$f" ]; then pass "$f" "./$f"; else fail "$f" "./$f — not found in repo root"; fi
  done
  for d in node_modules packages apps; do
    if [ -d "$d" ]; then pass "$d" "./$d"; else fail "$d" "./$d — not found in repo root (expects host-installed deps)"; fi
  done

  # dev-owned dirs (created by start; reported so a fresh clone fails loudly)
  for pair in "data|$dev_data" "workspace|$dev_workspace" "agent|$dev_agent"; do
    label="${pair%%|*}"; path="${pair#*|}"
    if [ -d "$path" ]; then pass "dev $label dir" "$path"; else warn "dev $label dir missing — start creates it" "$path"; fi
  done

  # dev agent.db family (created by start; reported here)
  if [ -f "$dev_db" ]; then pass "dev agent.db" "$dev_db"; else warn "dev agent.db missing — start creates + seeds it from prod" "$dev_db"; fi

  # prod-store mirrors (read-only; prod-impacting files are checked strictly)
  if [ -d "$kb_path" ]; then pass "kb (RO)" "$kb_path"; else fail "kb (RO)" "$kb_path — not a directory; set OMP_DECK_KB_HOST"; fi
  ensure_dir "$skills_path" "skills (RO)" "set OMP_DECK_SKILLS_HOST"
  ensure_dir "$agents_path" "agents (RO)" "set OMP_DECK_AGENTS_HOST"
  ensure_dir "$commands_path" "commands (RO)" "set OMP_DECK_COMMANDS_HOST"
  ensure_file "$models_yml" "models.yml (RO)" "set OMP_DECK_MODELS_YML_HOST"
  ensure_file "$config_yml" "config.yml (RO)" "set OMP_DECK_CONFIG_YML_HOST"
  ensure_file "$extension_host" "omp-native.js (RO)" "set OMP_DECK_EXTENSION_HOST — prod config is never auto-created"
  ensure_dir "$plugins_path" "plugins (RO)" "set OMP_DECK_PLUGINS_HOST"
  ensure_file "$marketplaces" "marketplaces.json (RO)" "set OMP_DECK_MARKETPLACES_HOST — prod config is never auto-created"
  ensure_dir "$projects_path" "Projects (RO)" "set OMP_DECK_PROJECTS_BASE_DIR"
  ensure_dir "$docs_path" "Documents (RO)" "set OMP_DECK_DOCS_HOST"
  ensure_dir "$downloads_path" "Downloads (RO)" "set OMP_DECK_DOWNLOADS_HOST"
  ensure_dir "$pictures_path" "Pictures (RO)" "set OMP_DECK_PICTURES_HOST"

  summary "dev"
}

# ── actions ────────────────────────────────────────────────────────────────
dev_ensure_dirs() {
  mkdir -p "$dev_data" "$dev_workspace" "$dev_agent"

  if [ ! -w "$dev_agent" ]; then
    echo "  note: $dev_agent is not writable by you — chown -R \$(id -un):\$(id -gn) $dev_agent before 'start'"
  fi

  # stale ./kb check — warns if the old repo-relative path exists alongside .env-resolved paths
  if [ -d ./kb ] && [ "./kb" != "$kb_path" ]; then
    echo "  note: stray ./kb found (stale, repo-relative). Bind mounts use .env paths; if unused, remove it."
  fi
}

dev_seed_db() {
  # prod db → dev-owned store; one-time only (dev file exists → never re-seeded)
  if [ -s "$db_path" ] && [ ! -s "$dev_db" ]; then
    cp -f "$db_path" "$dev_db" 2>/dev/null || true
    [ -f "$db_path-shm" ] && cp -f "$db_path-shm" "$dev_db-shm" 2>/dev/null || true
    [ -f "$db_path-wal" ] && cp -f "$db_path-wal" "$dev_db-wal" 2>/dev/null || true
    echo "  seeded dev agent.db from prod store (one-time; never re-seeded)."
  fi
}

# ── commands ────────────────────────────────────────────────────────────────
CMD="${1:-start}"

case "$CMD" in
  start)
    TARGET="${2:-dev}"
    [ "$TARGET" = "dev" ] || [ "$TARGET" = "prod" ] || {
      echo "Usage: $0 start [dev|prod] | foreground | stop | status | logs | check"
      exit 1
    }
    if [ "$TARGET" = "prod" ]; then
      echo "Starting omp-deck on $(env_var OMP_DECK_HOST 127.0.0.1) (prod; binds host network)"
      if [ -z "$(env_var OMP_DECK_AUTH_PASSWORD)" ]; then
        echo "  gate: OFF — OMP_DECK_AUTH_PASSWORD is unset (everything served on the bind address)"
      else
        echo "  gate: ON — OMP_DECK_AUTH_PASSWORD set (/login required)"
      fi

      # managed state only — prod config files are never created
      mkdir -p "$data_path" "$workspace_path"
      touch_sidecars "$db_path"
      if ! preflight_prod; then
        echo "Prod preflight failed — fix the paths above (see .env.example) and re-run."
        exit 1
      fi
      "${COMPOSE_PROD[@]}" up -d --build
      echo "Deck up (prod). Web on port 5173 (self-signed HTTPS)."
      exit 0
    fi

    # dev
    dev_ensure_dirs
    touch_sidecars "$dev_db"
    dev_seed_db
    if ! preflight_dev; then
      echo "Dev preflight failed — fix the paths above (see .env.example) and re-run."
      exit 1
    fi
    echo "Starting omp-deck on 127.0.0.1:5174 (dev)"
    "${COMPOSE_DEV[@]}" up -d --build
    echo "Deck up at $DECK_URL (dev)."
    open "$DECK_URL" 2>/dev/null || true
    ;;

  foreground)
    echo "Foreground (dev) — Ctrl+C to stop"
    dev_ensure_dirs
    touch_sidecars "$dev_db"
    dev_seed_db
    if ! preflight_dev; then
      echo "Dev preflight failed — fix the paths above (see .env.example) and re-run."
      exit 1
    fi
    "${COMPOSE_DEV[@]}" up --build
    ;;

  check)
    FAILURES=(); WARNINGS=()
    prod_ok=1
    preflight_prod || prod_ok=0
    FAILURES=(); WARNINGS=()
    dev_ok=1
    preflight_dev || dev_ok=0
    echo
    echo "Summary:"
    if [ "$prod_ok" = 1 ] && [ "$dev_ok" = 1 ]; then
      echo "  prod + dev both preflight OK — safe to start"
      exit 0
    fi
    [ "$prod_ok" = 0 ] && echo "  prod preflight FAILED"
    [ "$dev_ok" = 0 ] && echo "  dev preflight FAILED"
    exit 1
    ;;

  stop)
    echo "Stopping omp-deck"
    "${COMPOSE_DEV[@]}" down
    ;;

  status)
    "${COMPOSE_DEV[@]}" ps
    ;;

  logs)
    "${COMPOSE_DEV[@]}" logs --tail=100 server
    ;;

  *)
    sed -n '2,25p' "$0"  # usage header
    exit 1
    ;;
esac
