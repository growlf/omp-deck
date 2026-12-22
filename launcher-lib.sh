#!/usr/bin/env bash
# launcher-lib.sh — the pure, side-effect-free URL/path logic from
# Start-OMP-Deck.sh, extracted so it can be unit-tested by
# launcher-lib.test.mjs. Source this; do NOT execute it.

direct_data_dir() {
  local explicit="${OMP_DECK_DATA_DIR:-}"
  # Blank/whitespace-only counts as unset — matches bin/omp-deck.mjs and
  # apps/server/src/env-store.ts.
  explicit="${explicit#"${explicit%%[![:space:]]*}"}"
  explicit="${explicit%"${explicit##*[![:space:]]}"}"
  if [ -n "$explicit" ]; then printf '%s' "$explicit"; else printf '%s' "$HOME/.omp-deck"; fi
}

direct_url() {
  # Mirror the server's own TLS rule exactly (apps/server/src/index.ts):
  # HTTPS only when BOTH certs are present and OMP_DECK_DEV is not exactly "1".
  local scheme=http
  if [ -f apps/web/ssl/server.pem ] && [ -f apps/web/ssl/server-key.pem ] && [ "${OMP_DECK_DEV:-}" != "1" ]; then scheme=https; fi
  printf '%s://%s:%s' "$scheme" "${OMP_DECK_HOST:-127.0.0.1}" "${OMP_DECK_PORT:-8788}"
}
