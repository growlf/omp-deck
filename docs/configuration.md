# Configuration

omp-deck reads configuration from three layers, in priority order:

1. **Process environment** — values set in the launching shell (or systemd
   unit, or Docker `-e`). Always win.
2. **Deck-managed `.env`** — file the deck writes when you save through the
   Settings → Env UI. Loaded into `process.env` at boot.
3. **Built-in defaults** — declared in
   `apps/server/src/config.ts` and `apps/server/src/env-schema.ts`.

The Settings → Env UI edits layer 2 only. It never overwrites layer 1: if you
launched the deck with `OMP_DECK_PORT=9000` in the shell, the Settings page
still shows port 9000 as the active value with source `process env`, and
saving a new value writes to the managed `.env` (where it will take effect
only after you remove the shell override and restart).

See [.env.example](../.env.example) for a copy-paste template with comments.

## Where the managed `.env` lives

| Deployment | Path | Override |
|---|---|---|
| CLI (direct install) — **default** | `~/.omp-deck/.env` (default; shim-owned, no cwd fallback) | `OMP_DECK_DATA_DIR` / `OMP_DECK_DB_PATH` |
| Container (prod) — optional | `/data/omp-deck/.env` (host: `./data/.env`) | `OMP_DECK_DB_PATH` / `OMP_DECK_DATA_DIR` (both are set by compose — `.env` cannot override them) |
| Container (dev) — optional | `/data/omp-deck/.env` (host: `./.deck-dev/data/.env`) | `OMP_DECK_DB_PATH` is set by compose (`.env` cannot override it) |

The managed `.env` is always `<dataDir>/.env`, where `<dataDir>` is `OMP_DECK_DATA_DIR` (trimmed), else `~/.omp-deck` — it is never derived from `OMP_DECK_DB_PATH`. The direct-install shim (`bin/omp-deck.mjs`) sets `OMP_DECK_DATA_DIR` to `~/.omp-deck` (override `OMP_DECK_DATA_DIR`) and `OMP_DECK_DB_PATH` to `<dataDir>/deck.db` by default, so the managed `.env` lands in `~/.omp-deck/.env` and the server logs/pidfile/uploads/drafts live alongside it.

The same directory holds:

- `env-audit.log` — append-only `timestamp | key | action (set/unset/reveal)`.
  Values are never logged.
- `telegram-bridge.db` — chat→session map (only when the bridge runs).

## Direct install (default)

The default path is a bun process on the host — no container. The repo ships two entry points:

- `bin/omp-deck.mjs` — the foreground shim (`node bin/omp-deck.mjs`). It resolves the data dir (`OMP_DECK_DATA_DIR`, default `~/.omp-deck`), exports `OMP_DECK_DB_PATH`, `OMP_DECK_UPLOADS_ROOT`, `OMP_DECK_WEB_DIST` (the built SPA at `apps/web/dist` — built once with `bun run build`), `OMP_DECK_DEFAULT_CWD`, `OMP_DECK_STARTER_SKILLS_DIR`, `OMP_DECK_STARTER_EXTENSIONS_DIR`, and spawns `bun apps/server/src/index.ts`. It refuses to start without bun on PATH and prints an actionable message.
- `bash Start-OMP-Deck.sh` — the launcher: `start` (default) brings it up detached (log + pidfile in the data dir), `foreground` runs it in the terminal, `stop`/`status`/`logs` manage the detached process, `check` runs the preflight.

- Ports: `8788` — server + web UI on one port (the server serves the built web bundle itself; **there is no separate Vite process** — that surface is for the optional container path and for `bun run dev`).
- Web served by the server from the built `apps/web/dist` — plain HTTP by default. Self-signed TLS (HTTPS from `apps/web/ssl/`, same CA model as the container prod path) is used when `server.pem` + `server-key.pem` are present and not in dev.
- Host binding: `OMP_DECK_HOST` (default `127.0.0.1`, loopback). Set `OMP_DECK_HOST=0.0.0.0` to expose it beyond loopback — in which case set `OMP_DECK_AUTH_PASSWORD` (or front it with a proxy/tunnel) at the same time.
- Config files (the agent dir, the KB) are never auto-created — the launcher fails loudly if bun/node_modules/dist are missing; only managed state (the data dir itself) is auto-created at start. The managed `.env` is created on first boot inside the data dir.

**Development (direct, on host).** `bun run dev` in a git worktree: the server runs `bun --hot` and Vite serves the SPA on `5173` (proxied to the server port, which follows `OMP_DECK_PORT`/`OMP_DECK_HOST`). Development runs against the same `~/.omp/agent` + `~/kb` as the production deck — nothing is isolated.

## Container deployments (optional)

Web URLs: `https://127.0.0.1:5173` (prod — self-signed, Vite serves TLS from `apps/web/ssl/`) · `http://127.0.0.1:5174` (dev — plain HTTP, `OMP_DECK_DEV=1`).

**Prod** — `docker compose up -d --build` from the repo root. Runs host networking — no `ports:` section; the server binds OMP_DECK_HOST directly to host interfaces (the default compose file binds `127.0.0.1` — loopback only):

- Ports: `8788` (server) + `5173` (Vite) — served on the host's interfaces, not published.
- Host-side binds (defaults): the owner's `$HOME` → `$HOME`, read-write at the same path — the deck is a web-reflection of the CLI (everything the CLI can see — agent config, sessions, skills, projects, documents, the kb — is readable/editable). The container runs as uid:gid 1000, the owner's own identity — no supplemental users, no sudo. Plus: `./data` → `/data/omp-deck` (RW — the managed state dir: `deck.db` + the managed `.env` with the auth password and provider keys, kept OUT of the home) · `./apps/web/ssl` → `/app/apps/web/ssl` (read-only).
- Key env: `OMP_DECK_HOST=127.0.0.1` (in-container default), `OMP_DECK_PORT=8788`,
  `OMP_DECK_WEB_PORT=5173`, `OMP_DECK_WEB_DIST=""` (explicit empty is authoritative — no
  fallback to cwd-relative layouts; the server serves no static dist and Vite owns the
  web half), `OMP_DECK_KB_ROOT=$HOME/kb` (resolved from `$HOME`),
  `OMP_DECK_DATA_DIR=/data/omp-deck`, `OMP_DECK_DB_PATH=/data/omp-deck/deck.db`,
  `NODE_ENV=production`, `LOG_LEVEL=info`.
- Web served by Vite: `https://127.0.0.1:5173` (browser will warn on the self-signed cert — accept once). The image ships an optional shared-password gate — set `OMP_DECK_AUTH_PASSWORD` to require a login before anything serves (or front it with Tailscale/SSH tunnel/a proxy). When you bind beyond loopback (`OMP_DECK_HOST=0.0.0.0`), set the gate (or the proxy) at the same time.
- Config files (everything under `$HOME` — agent config, sessions, skills, projects) are never auto-created — the launcher fails loudly if the home or the agent dir is missing. Only managed state (`./data`, `./.deck-dev/`) is auto-created at start.

**Dev** — `bash Start-OMP-Deck.sh` (Windows: `Start-OMP-Deck.cmd`). Runs host networking — no `ports:` section; dev sets `OMP_DECK_HOST=127.0.0.1` so the server binds the host loopback only; plain HTTP by default (`OMP_DECK_DEV=1` — the prod `apps/web/ssl/` dir is never read in dev):

- Ports: `8789` (server) + `5174` (Vite) — served on the host loopback, not published.
- Data/agent/workspace live under `./.deck-dev/` by default — dev-owned, never prod's live data; override with `OMP_DECK_DEV_DATA_DIR` / `OMP_DECK_DEV_AGENT_DIR` / `OMP_DECK_DEV_WORKSPACE`. `agent.db` (+ WAL/shm) seeded once by the launcher from the prod store (`$OMP_DECK_HOST_HOME/.omp/agent/agent.db`) on first boot, never re-seeded once it exists. The real KB, skills, agents, commands, `models.yml`, `config.yml`, `omp-native.js`, plugins, `marketplaces.json`, `Projects/`, `Documents`, `Downloads`, `Pictures` bind-mount READ-ONLY — each from the matching `OMP_DECK_*_HOST` in the repo `.env` (`OMP_DECK_KB_HOST` · `OMP_DECK_SKILLS_HOST` · `OMP_DECK_AGENTS_HOST` · `OMP_DECK_COMMANDS_HOST` · `OMP_DECK_MODELS_YML_HOST` · `OMP_DECK_CONFIG_YML_HOST` · `OMP_DECK_EXTENSION_HOST` · `OMP_DECK_PLUGINS_HOST` · `OMP_DECK_MARKETPLACES_HOST` · `OMP_DECK_PROJECTS_BASE_DIR` · `OMP_DECK_DOCS_HOST` · `OMP_DECK_DOWNLOADS_HOST` · `OMP_DECK_PICTURES_HOST`), all defaulting repo-relative; dev workspace is `./.deck-dev/workspace`.
- Web served by Vite: `http://127.0.0.1:5174`. Stop via the launcher.

**`.env` story.** Two layers, different files:
- The repo-root `.env` (gitignored) is the compose-level override — `docker compose` interpolates it against the worktree's `docker-compose.yml`. `.env.example` (committed) documents what it can carry: the host-level bind-mount and host vars (`OMP_DECK_HOST_HOME` — the owner's home, the one RW mount · `OMP_DECK_SSL_DIR_HOST` · `OMP_DECK_DATA` · `OMP_DECK_HOST` · `OMP_DECK_AUTH_PASSWORD`), the dev-only `OMP_DECK_DEV_DATA_DIR` / `OMP_DECK_DEV_WORKSPACE` / `OMP_DECK_DEV_AGENT_DIR`, the 13 dev RO-mirror vars (`OMP_DECK_KB_HOST`, `OMP_DECK_SKILLS_HOST`, `OMP_DECK_AGENTS_HOST`, `OMP_DECK_COMMANDS_HOST`, `OMP_DECK_MODELS_YML_HOST`, `OMP_DECK_CONFIG_YML_HOST`, `OMP_DECK_EXTENSION_HOST`, `OMP_DECK_PLUGINS_HOST`, `OMP_DECK_MARKETPLACES_HOST`, `OMP_DECK_PROJECTS_BASE_DIR`, `OMP_DECK_DOCS_HOST`, `OMP_DECK_DOWNLOADS_HOST`, `OMP_DECK_PICTURES_HOST`), and the provider keys (`ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY`), not the container-side runtime `OMP_DECK_*` values (ports, KB root, data dir, log level — all of which live in the compose file and are not `.env`-editable).

Note on the direct install: the repo-root `.env` is compose-only — the direct install never reads it (the data dir is shim-owned with no cwd fallback). A stale repo-root `.env` with e.g. `OMP_DECK_AUTH_PASSWORD` has no effect on the direct path — the direct install honors only process env + the managed `.env` in the data dir. (Accepted as-is, 2026-12-19 — the repo-root `.env` may still be used for the optional container path. See `docs/plans/deck-server-direct-install.md`.)

- Settings → Env UI writes the deck-managed `.env` inside the data dir (`<dataDir>/.env`, e.g. `./data/.env` on the host in the container) — the deck's own runtime layer, not the compose `.env`. It carries the `OMP_DECK_*` runtime overrides and takes effect after the server restarts, once any process-env override is removed.

## Variable reference

### Network

| Var | Default | Restart? | Notes |
|---|---|---|---|
| `OMP_DECK_HOST` | `127.0.0.1` | yes | Bind host. Dev sets `127.0.0.1`. Prod binds `127.0.0.1` by default — set `0.0.0.0` to expose it beyond loopback — and then set `OMP_DECK_AUTH_PASSWORD` (or front it with a proxy/tunnel) at the same time. |
| `OMP_DECK_PORT` | `8788` | yes | HTTP + WebSocket port. Prod `8788`; dev `8789`. |
| `OMP_DECK_WEB_PORT` | `5173` | yes | Vite server port — serves the web in prod (`5173`) and dev (`5174`). Proxies `/api` and `/ws` to `OMP_DECK_PORT`. |
| `OMP_DECK_API_BASE` | derived | no | Loopback URL standalone bridge processes use. Derived from host+port when unset. |
| `OMP_DECK_AUTH_PASSWORD` | _(unset — gate off)_ | yes | Shared-password gate at the HTTP edge: `/login` page, rate-limited logins + audit log. Unset = no gate (the server logs a loud warning when bound beyond loopback). |
| `OMP_DECK_AGENT_TOKEN` | _(unset — minted at boot)_ | yes | In-process agent token, minted + injected into the server's own env at boot — NOT a user-config value. The agent (bash/hooks running under the deck) reads it and hits `/api/*` without a session cookie. Never logged, never returned. `/ws` and `/uploads` stay session-cookie-only. The token is inherited by the deck's spawned child processes (deck sessions, telegram bridge, routine runner), which is the intended blast radius: in-process trusted callers only. Do not set this variable — it is minted at boot. |

### Workspaces

| Var | Default | Restart? | Notes |
|---|---|---|---|
| `OMP_DECK_DEFAULT_CWD` | owner home | no | Working dir for new chat sessions. |
| `OMP_DECK_WORKSPACES` | _(none)_ | no | Comma-separated extra workspace roots shown in the picker. |

Values set in the launching shell override the managed `.env`, so Settings → Workspaces changes have no effect while a shell value is set.

### omp SDK

| Var | Default | Restart? | Notes |
|---|---|---|---|
| `OMP_MODEL` | SDK default | next session | Default model id (e.g. `llama.cpp/inkling-2-mini`). Not consumed by the SDK path yet (wiring pending) — the SDK uses the default model from `~/.omp/agent/config.yml`. The model picker in the chat header overrides per-session. |
| `PI_NO_TITLE` | _(unset)_ | next session | Set truthy to disable SDK auto-title generation. |

### Auto-start (off by default)

| Var | Default | Restart? | Notes |
|---|---|---|---|
| `OMP_DECK_AUTO_START` | _(unset — disabled)_ | no | Prompt fired automatically when a new session opens. Disabled by default (unset/empty/`0`/`false` → null); set to `/start` (or another command) to opt in. Requires `~/.omp/agent/commands/start.md` to exist (see [start-command-template](./start-command-template.md)). |
| `OMP_DECK_IDLE_TIMEOUT_MS` | `300000` (5 min) | no | Milliseconds before an unsubscribed idle session is reaped. `0` disables reaping. |

### Storage

| Var | Default | Restart? | Notes |
|---|---|---|---|
| `OMP_DECK_DB_PATH` | `<cwd>/data/deck.db` | yes | SQLite database path. Containers set it explicitly (`/data/omp-deck/deck.db` prod, `/data/omp-deck/deck.dev.db` dev). Use absolute path in production. |
| `OMP_DECK_DATA_DIR` | `~/.omp-deck` | yes | Directory for managed `.env`, audit log, bridge state. Set by the direct-install shim by default (`env-store`'s fallback matches); override `OMP_DECK_DATA_DIR`. Containers: `/data/omp-deck`. Not settable from `.env` (compose sets it). |
| `OMP_DECK_DRAFTS_ROOT` | `<dataDir>/drafts` | yes | Directory of per-session draft JSON files (one file per session). |
| `OMP_DECK_UPLOADS_ROOT` | `<dataDir>/uploads` | yes | Directory for per-session upload files. |
| `OMP_DECK_WEB_DIST` | `undefined` (no fallback) | yes | Static web bundle dir. Containers set it to `""` (explicit empty → serving disabled, no fallback), so the server serves no static dist and Vite owns the web half. When unset: cwd-relative `public/`, `../web/dist`, `../../apps/web/dist`. |
| `OMP_DECK_KB_ROOT` | `$HOME/kb` | yes | Knowledge base root. In the prod compose it is fixed to `$HOME/kb`. |
| `OMP_KB_CAPTURE_DIR` (starter extension, optional) | `<kb>/captures/` | no | Capture dir for the `plannotator-kb` starter extension. Must stay inside the KB root; a value pointing outside the root is rejected at capture time. |
| `OMP_DECK_ROADMAP_PATH` | `<repo>/ROADMAP.md` | no | Path to the roadmap file (the deck renders it as a view). Prod compose points it at the dev checkout's `ROADMAP.md` — override in the compose env if the fork lives elsewhere. |

### Logging

| Var | Default | Restart? | Notes |
|---|---|---|---|
| `LOG_LEVEL` | `info` | no | `debug` / `info` / `warn` / `error`. Hot-applied. |

### Telegram bridge

The bridge is a separate Bun process (`apps/bridges/telegram/`) supervised by
the deck. None of these vars are required for the deck itself.

| Var | Default | Restart? | Notes |
|---|---|---|---|
| `TELEGRAM_BOT_TOKEN` | _(unset)_ | bridge | From @BotFather. Sensitive. |
| `TELEGRAM_ALLOWED_USERS` | _(unset)_ | bridge | Comma-separated numeric Telegram user IDs. Required. |
| `TELEGRAM_BRIDGE_DB_PATH` | `<dataDir>/telegram-bridge.db` | bridge | SQLite chat→session map. |

See [docs/telegram.md](./telegram.md) for the full bridge setup.

### Provider API keys

Read by the omp SDK directly from `process.env`. Set them in the host `.env`
(compose passes them through) or in Settings → Env (managed `.env` at
`<dataDir>/.env`). Either path wins over the other: the launching shell beats
the managed file; a blank shell value counts as unset. The deck Settings UI
shows them masked; reveal requires a loopback request.

| Var | Sensitive? | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | yes | Claude API. |
| `OPENAI_API_KEY` | yes | OpenAI API. |
| `OPENROUTER_API_KEY` | yes | OpenRouter aggregator. |
| `GROQ_API_KEY` | yes | Groq API. |
| `GOOGLE_API_KEY` | yes | Gemini API. |
| `XAI_API_KEY` | yes | xAI / Grok API. |

If you authenticated via `omp` CLI (OAuth), the SDK reads credentials from
`~/.omp/agent/auth.db` instead of env vars. Either path works.

### Maintenance gate

The installed maintenance-gate extension nudges the agent toward the
release/health milestones. The deck honors these by setting/skipping
`OMP_DECK_ORG_ROOT` at boot and passes them through to new sessions.

| Var | Default | Restart? | Notes |
|---|---|---|---|
| `OMP_DECK_MAINTENANCE_GATE_DISABLED` | _(unset — gate on)_ | no | Truthy disables the gate for new sessions (also skips auto-set `OMP_DECK_ORG_ROOT`). |
| `OMP_MAINTENANCE_GATE_MIN_OP_MSGS` | `4` | no | Operator messages since last release event before the gate may fire again. |
| `OMP_MAINTENANCE_GATE_MIN_RELEASE_AGE_MS` | `480000` | no | Wall-clock ms since last release event before the gate may fire again. |
| `OMP_MAINTENANCE_GATE_FIRE_FLOOR_MS` | `1500000` | no | Wall-clock ms between consecutive fires (cross-session, disk-backed). |
| `OMP_DECK_ORG_ROOT` | `~/kb` | no | Org root the gate anchors captures to. Auto-set by the server unless overridden or disabled. |

### SDK agent dir & misc

| Var | Default | Restart? | Notes |
|---|---|---|---|
| `PI_CODING_AGENT_DIR` | `~/.omp/agent/` | no | SDK agent tree (sessions, auth, skills, agents). Wins over the default; same convention the SDK documents. |
| `OMP_DECK_MEMORY_ROOT` | `<dataDir>/memory` | no | Memory root (facts/sessions/preferences). Overridden by `OMP_DECK_DATA_DIR` when set. |
| `OMP_DECK_DISABLE_UPDATE_CHECK` | _(unset)_ | no | Set truthy to disable the registry update check (locked-down hosts). |
| `OMP_DECK_BUILD_SHA` | _(unset)_ | no | Build SHA stamped into the UI build label; set in the image build/CI. |
| `OMP_DECK_KB_EXCLUDE_DIRS` | _(unset)_ | no | Comma-separated KB subdirs to exclude from walks. |
| `OMP_DECK_WATCH_SKILLS` / `OMP_DECK_WATCH_MEMORY` / `OMP_DECK_WATCH_KB` | on | no | Set `0` to disable the corresponding filesystem watcher. |
| `OMP_DECK_INSTALL_STARTER_SKILLS` / `OMP_DECK_INSTALL_STARTER_EXTENSIONS` | on | no | Set `0` to skip the auto-install of starter skills/extensions at boot. |
| `OMP_DECK_STARTER_SKILLS_DIR` / `OMP_DECK_STARTER_EXTENSIONS_DIR` | _(unset)_ | no | Override the starter skills/extensions source directory. |
| `OMP_BRIDGE_TELEGRAM_ENTRY` | _(unset)_ | bridge | Override the telegram bridge entry script/path. |
| `OMP_DECK_DEV_DATA_DIR` / `OMP_DECK_DEV_WORKSPACE` / `OMP_DECK_DEV_AGENT_DIR` | repo-relative | no | Dev stack only — where dev-owned state lives (`./.deck-dev/{data,workspace,agent}`). Read by the compose overlay + launcher, never by the server. |

## Restart semantics

Vars with `Restart?: yes` need a full server restart to take effect — typically
because they affect the bind socket, the SQLite file path, or the web bundle
location. The Settings UI surfaces a "Restart server to apply" banner with a
one-click button (`POST /api/server/restart`) when you save one.

Vars with `Restart?: no` hot-apply: `LOG_LEVEL` flips the logger threshold,
`OMP_DECK_IDLE_TIMEOUT_MS` re-arms the reaper, `OMP_DECK_AUTO_START` updates
the bridge in-process, etc.

Vars with `Restart?: bridge` mean the deck server keeps running, but the
relevant bridge process (e.g. telegram) must be restarted via Settings →
Messaging → Restart.

Vars with `Restart?: next session` apply only to sessions created **after**
the change — existing in-memory sessions keep their original values.
