#!/usr/bin/env bash
# Detect omp-deck server port from env, running process, or default
PORT="${OMP_DECK_PORT:-}"
if [ -z "$PORT" ]; then
  # Try to find a bun process listening on a port
  PORT=$(ss -tlnp 2>/dev/null | grep 'bun' | grep -oP ':\K\d+' | sort -un | head -1 | tr -d ':')
fi
echo "${PORT:-8788}"
