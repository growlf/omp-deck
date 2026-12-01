#!/usr/bin/env bash
# Detect omp-deck server port from env, running process, or default.
# Linux dev environments only — requires `ss` (not shipped on macOS).
PORT="${OMP_DECK_PORT:-}"
if [ -z "$PORT" ]; then
  # Try to find a bun process listening on a port (first match; the dev
  # server is usually the bun process that actually holds the port).
  PORT=$(ss -tlnp 2>/dev/null | grep 'bun' | head -1 | grep -oE ':[0-9]+' | tr -d ':')
fi
echo "${PORT:-8788}"
