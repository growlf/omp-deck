# omp-deck — project guidance

Web UI for the omp agent (repo `growlf/omp-deck`; old abandoned upstream
`Shreyans13/omp-deck` — never PR/issues against it). Built with Bun;
prod runs as docker-compose container `omp-deck-omp-deck-1` (host network,
https 8788/5173), dev as read-only stack.

## omp-deck product intent (durable)

- The **prod service is a GUI with all the access the CLI has** — file access
  (read/edit/create/delete), config, sessions. Never describe it as a
  read-only viewer; it is not one. Do not silently weaken it to read-only.
- The KB bind (`${OMP_DECK_KB_HOST:-./kb}` → `/home/bun/kb`) is **writable**;
  the Projects / Documents / Downloads / Pictures trees are also writable.
  Only the whole-`agent`-dir base, the extension file, and the SSL cert dir
  are read-only (`docker-compose.yml`). The dev stack is the read-only variant.

## kb cockpit layout (as landed 2026-12-09)

- Single plain-markdown root per deck (`OMP_DECK_KB_ROOT`, prod binds
  `/home/netyeti/kb` RW). Karpathy-style llm-wiki at root: AGENTS.md rules,
  README.md hub, frontmatter `type/created/updated/tags`, `[[wiki-links]]`,
  hub indexes.
- `thoughts/` subtree is ephemeral (one file per thought under
  `thoughts/thoughts/`, `thoughts.py` CLI, derived `INDEX.md`, own AGENTS.md +
  session hooks) and is indexed by the cockpit like any other directory —
  no `OMP_DECK_KB_EXCLUDE_DIRS` override.

## Lifecycle rules

Lifecycle rules (session start, before/after a tool call) belong in hooks
(`.omp/hooks/pre/*.{ts,js}`, `post/*.{ts,js}`), not in prose. `AGENTS.md`
carries only static, durable guidance.
