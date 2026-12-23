#!/usr/bin/env bash
# Add an item to the prod omp-deck inbox.
#
# Resolves the password (OMP_DECK_AUTH_PASSWORD, else ~/.omp-deck/.env),
# logs in, POSTs the item, prints the resulting id. NEVER prints the password
# or the session cookie.
#
# Usage:
#   scripts/add-item.sh --kind KIND --title "Title" [--body "..." | --body-file PATH] [--source "..."] [--dry-run]
#   --kind  email|ticket|idea|decision|investigation|capture   (required)
#   --title Title                                                  (required)
#   --dry-run  print the resolved request instead of sending it
#
# Env overrides:
#   OMP_DECK_HOST / OMP_DECK_PORT   (default 192.168.42.104 / 8788; on this machine the direct-install prod binds the LAN IP — loopback:8788 is refused. 127.0.0.1:8787 is billion-context, NOT the deck. For the unauthenticated dev deck use OMP_DECK_HOST=127.0.0.1 OMP_DECK_PORT=8789)
#   OMP_DECK_ENV_FILE                (default ~/.omp-deck/.env — the direct-install managed data dir; the repo .env is NOT read)
#   OMP_DECK_AUTH_PASSWORD           (overrides the .env read)
set -euo pipefail

ENV_FILE="${OMP_DECK_ENV_FILE:-$HOME/.omp-deck/.env}"
HOST="${OMP_DECK_HOST:-192.168.42.104}"
PORT="${OMP_DECK_PORT:-8788}"

KIND=""; TITLE=""; BODY=""; BODY_FILE=""; SOURCE=""; DRY_RUN=0
while [ $# -gt 0 ]; do
  case "$1" in
    --kind) KIND="$2"; shift 2;;
    --title) TITLE="$2"; shift 2;;
    --body) BODY="$2"; shift 2;;
    --body-file) BODY_FILE="$2"; shift 2;;
    --source) SOURCE="$2"; shift 2;;
    --dry-run|--help) if [ "$1" = "--dry-run" ]; then DRY_RUN=1; shift; else sed -n '2,13p' "$0"; exit 0; fi;;
    *) echo "unknown flag: $1" >&2; exit 2;;
  esac
done

if [ -z "$KIND" ] || [ -z "$TITLE" ]; then
  echo "usage: add-item.sh --kind KIND --title \"Title\" [--body \"...\" | --body-file PATH] [--source \"...\"] [--dry-run]" >&2
  exit 2
fi
case "$KIND" in email|ticket|idea|decision|investigation|capture) ;; *) echo "invalid kind: $KIND" >&2; exit 2;; esac
if [ -n "$BODY_FILE" ]; then BODY=$(cat "$BODY_FILE"); fi

PW="${OMP_DECK_AUTH_PASSWORD:-}"
if [ -z "$PW" ] && [ -f "$ENV_FILE" ]; then
  PW=$(grep -E '^[[:space:]]*OMP_DECK_AUTH_PASSWORD[[:space:]]*=' "$ENV_FILE" | head -1 | sed 's/^[^=]*=//' | tr -d '\r')
fi

if [ "$DRY_RUN" = 1 ]; then
  echo "dry-run:"
  echo "  host:  $HOST:$PORT"
  echo "  kind:  $KIND"
  echo "  title: $TITLE"
  echo "  body:  ${BODY:-}"
  echo "  source: ${SOURCE:-}"
  echo "  password: $([ -n "$PW" ] && echo '(resolved from env/.env — will not be printed)' || echo 'NOT FOUND')"
  exit 0
fi

[ -n "$PW" ] || { echo "no password: set OMP_DECK_AUTH_PASSWORD (or place it in $ENV_FILE)" >&2; exit 1; }

TDIR=$(mktemp -d /tmp/_inbox_item.XXXXXX)
trap 'rm -rf "$TDIR"' EXIT

HDR="$TDIR/hdr"
curl -sk -o /dev/null -D "$HDR" -X POST "https://$HOST:$PORT/login" \
  -H 'content-type: application/x-www-form-urlencoded' \
  --data-urlencode "password=$PW"
head -1 "$HDR" | grep -q " 303" || { echo "login failed: $(head -1 "$HDR")" >&2; echo "hint: an exported OMP_DECK_AUTH_PASSWORD in the launcher shell wins over the managed .env (fallback-only) — if this .env 401s, the launcher exported a different value; ask the user rather than guessing" >&2; exit 1; }
grep -i '^set-cookie:' "$HDR" | cut -d';' -f1 | tr -d '\r' > "$TDIR/cookie"

PAYLOAD="$TDIR/payload.json"
python3 -c 'import json,sys; print(json.dumps({"kind":sys.argv[1],"title":sys.argv[2],"body":sys.argv[3],"source":sys.argv[4]}))' \
  "$KIND" "$TITLE" "$BODY" "$SOURCE" > "$PAYLOAD"

OUT=$(curl -sk -o "$TDIR/out.json" -w '%{http_code}' -H 'content-type: application/json' -b "$TDIR/cookie" \
  -X POST --data-binary @"$PAYLOAD" "https://$HOST:$PORT/api/inbox")

if [ "$OUT" != 201 ]; then
  echo "inbox POST failed: HTTP $OUT — $(cat "$TDIR/out.json" | head -c 400)" >&2
  exit 1
fi

jq -r '"created: " + .id + " (" + .kind + ") — " + .title' "$TDIR/out.json"
