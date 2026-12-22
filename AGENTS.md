# omp-deck — project guidance

Web UI for the omp agent (repo `growlf/omp-deck`; old abandoned upstream
`Shreyans13/omp-deck` — never PR/issues against it). Built with Bun;
prod runs as a **direct install** (native Bun process on the host, web UI + API
on one port — https 8788 / plain HTTP), dev as a direct host-side workflow
(`bun run dev`, Vite on 5173). Docker compose remains an optional path.

## omp-deck product intent (durable)

- The **prod service is a GUI with all the access the CLI has** — file access
  (read/edit/create/delete), config, sessions. Never describe it as a
  read-only viewer; it is not one. Do not silently weaken it to read-only.
- The owner's **`$HOME` is shared live with the CLI** — the deck runs on the
  host (direct install) and reads/writes the same `~/.omp/agent` + `~/kb`
  the terminal CLI uses: agent config, sessions, skills, plugins, projects,
  documents, the kb — everything the CLI can see. No mount is involved: the
  deck is a web-reflection of the CLI by construction. Managed state
  (`deck.db` + the managed `.env` — auth password + provider keys) lives in
  `~/.omp-deck/` (override `OMP_DECK_DATA_DIR`), kept OUT of the agent home.
  The dev stack is the same shape: host process, same agent home, state in
  `~/.omp-deck/` (the optional dev launcher can isolate under `./.deck-dev/`).
  The optional container path (`docker-compose.yml`) keeps the same posture
  via RW bind `$HOME` → `$HOME`, with managed state in `./data` → `/data/omp-deck`.

## kb cockpit layout (as landed 2026-12-09)

- Single plain-markdown root per deck (`OMP_DECK_KB_ROOT`, `~/kb` by default). Karpathy-style llm-wiki at root: AGENTS.md rules,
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
