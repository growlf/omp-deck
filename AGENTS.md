# omp-deck — project guidance

Web UI for the omp agent (repo `growlf/omp-deck`; old abandoned upstream
`Shreyans13/omp-deck` — never PR/issues against it). Built with Bun;
prod runs as docker-compose container `omp-deck-omp-deck-1` (host network,
https 8788/5173), dev as read-only stack.

## omp-deck product intent (durable)

- The **prod service is a GUI with all the access the CLI has** — file access
  (read/edit/create/delete), config, sessions. Never describe it as a
  read-only viewer; it is not one. Do not silently weaken it to read-only.
- The owner's **home directory (`$HOME`) is bind-mounted read-write at the
  same path** — the deck is a web-reflection of the CLI: agent config, sessions,
  skills, plugins, projects, documents, the kb — everything the CLI can see
  (`docker-compose.yml`). The only read-only mount is the SSL cert dir.
  Managed state (`deck.db` + the managed `.env`) lives in `./data` →
  `/data/omp-deck`, deliberately kept OUT of the home mount. The dev stack is
  the read-only variant (surgical RO bind-mounts; dev state under
  `./.deck-dev/`).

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
