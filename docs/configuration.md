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

| OS | Path | Override |
|---|---|---|
| Windows | `%LOCALAPPDATA%\omp-deck\.env` | `OMP_DECK_DATA_DIR=…` |
| Linux | `$XDG_CONFIG_HOME/omp-deck/.env` (defaults to `~/.config/omp-deck/.env`) | `OMP_DECK_DATA_DIR=…` |
| macOS | `~/.config/omp-deck/.env` | `OMP_DECK_DATA_DIR=…` |

The same directory holds:

- `env-audit.log` — append-only `timestamp | key | action (set/unset/reveal)`.
  Values are never logged.
- `telegram-bridge.db` — chat→session map (only when the bridge runs).

## Container deployments

Web URLs: `http://127.0.0.1:5173` (prod) · `http://127.0.0.1:5174` (dev).

**Prod** — `docker compose up -d --build` from the repo root. Runs host networking — no `ports:` section; the server binds OMP_DECK_HOST directly to host interfaces (the default compose file binds `127.0.0.1` — loopback only):

- Ports: `8788` (server) + `5173` (Vite) — served on the host's interfaces, not published.
- Host-side binds (defaults): the whole `./agent` dir → `/home/bun/.omp/agent` (read-only whole-dir base — `hooks/`, `extensions/`, `AGENTS.md`, `models.yml`, `config.yml`, `omp-web/`, runtime caches stay read-only); the RW overlays mount real subdirs on top — `./skills` → `.../skills` · `./agent/{agents,commands,sessions,blobs}` → `.../{agents,commands,sessions,blobs}` (RW) · `./agent/agent.db` (+ `-shm`/`-wal`) → `.../agent.db` (RW) · `./plugins` → `.../plugins` (RW, marketplaces registry included) · `./kb` → `/home/bun/kb` (RW) · `./data` → `/data/omp-deck` (RW) · `./workspace` → `/workspace` (RW) · `./Projects` → `/home/bun/Projects` (read-write) · `./Documents`/`./Downloads`/`./Pictures` → `/home/bun/{Documents,Downloads,Pictures}` (read-write) · `./apps/web/ssl` → `/app/apps/web/ssl` (read-only).
- Key env: `OMP_DECK_HOST=127.0.0.1` (in-container default), `OMP_DECK_PORT=8788`,
  `OMP_DECK_WEB_PORT=5173`, `OMP_DECK_WEB_DIST=""` (explicit empty is authoritative — no
  fallback to cwd-relative layouts; the server serves no static dist and Vite owns the
  web half), `OMP_DECK_KB_ROOT=/home/bun/kb`,
  `OMP_DECK_DATA_DIR=/data/omp-deck`, `OMP_DECK_DB_PATH=/data/omp-deck/deck.db`,
  `NODE_ENV=production`, `LOG_LEVEL=info`.
- Web served by Vite: `http://127.0.0.1:5173`. The image ships an optional shared-password gate — set `OMP_DECK_AUTH_PASSWORD` to require a login before anything serves (or front it with Tailscale/SSH tunnel/a proxy). When you bind beyond loopback (`OMP_DECK_HOST=0.0.0.0`), set the gate (or the proxy) at the same time.
- Config files (`./agent`, `agent.db` + sidecars) are never auto-created — the launcher fails loudly with the var to set. Only managed state (`./data`, `./workspace`, `./.deck-dev/`, empty sidecars) is auto-created at start.

**Dev** — `bash Start-OMP-Deck.sh` (Windows: `Start-OMP-Deck.cmd`). Runs host networking — no `ports:` section; dev sets `OMP_DECK_HOST=127.0.0.1` so the server binds the host loopback only; plain HTTP by default — HTTPS when dev certs exist under `apps/web/ssl/` (`ca`/`server`/`server-key.pem`), in which case Vite serves HTTPS:

- Ports: `8789` (server) + `5174` (Vite) — served on the host loopback, not published.
- Data/agent/workspace live under `./.deck-dev/` by default — dev-owned, never prod's live data; override with `OMP_DECK_DEV_DATA_DIR` / `OMP_DECK_DEV_AGENT_DIR` / `OMP_DECK_DEV_WORKSPACE`. `agent.db` (+ WAL/shm) seeded once by the launcher from the prod store (`OMP_DECK_AGENT_DB_HOST`) on first boot, never re-seeded once it exists. The real `./kb`, `./skills`, `./agent/{agents,commands,models.yml,config.yml}` bind-mount READ-ONLY; dev workspace is `./.deck-dev/workspace`.
- Web served by Vite: `http://127.0.0.1:5174`. Stop via the launcher.

**`.env` story.** Two layers, different files:
- The repo-root `.env` (gitignored) is the compose-level override — `docker compose` interpolates it against the worktree's `docker-compose.yml`. `.env.example` (committed) documents what it can carry: the host-level bind-mount vars (`OMP_DECK_AGENT_DIR_HOST` / `OMP_DECK_SKILLS_HOST` / `OMP_DECK_AGENTS_HOST` / `OMP_DECK_COMMANDS_HOST` / `OMP_DECK_SESSIONS_HOST` / `OMP_DECK_BLOBS_HOST` / `OMP_DECK_AGENT_DB_HOST` / `OMP_DECK_MODELS_YML_HOST` / `OMP_DECK_CONFIG_YML_HOST` / `OMP_DECK_EXTENSION_HOST` / `OMP_DECK_EXTENSION_CONTAINER_PATH` / `OMP_DECK_PLUGINS_HOST` / `OMP_DECK_MARKETPLACES_HOST` / `OMP_DECK_KB_HOST` / `OMP_DECK_DATA` / `OMP_DECK_WORKSPACE` / `OMP_DECK_PROJECTS_BASE_DIR` / `OMP_DECK_DOCS_HOST` / `OMP_DECK_DOWNLOADS_HOST` / `OMP_DECK_PICTURES_HOST` / `OMP_DECK_SSL_DIR_HOST` / `OMP_DECK_HOST_HOME`, plus the dev-only `OMP_DECK_DEV_DATA_DIR` / `OMP_DECK_DEV_WORKSPACE` / `OMP_DECK_DEV_AGENT_DIR`), not the container-side runtime `OMP_DECK_*` values (those live in the compose file).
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

### Workspaces

| Var | Default | Restart? | Notes |
|---|---|---|---|
| `OMP_DECK_DEFAULT_CWD` | `process.cwd()` | no | Working dir for new chat sessions. |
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
| `OMP_DECK_DB_PATH` | `apps/server/data/deck.db` | yes | SQLite database path. Use absolute path in production. |
| `OMP_DECK_DATA_DIR` | `%LOCALAPPDATA%/omp-deck` (Win) / `$XDG_CONFIG_HOME/omp-deck` (Unix) | yes | Directory for managed `.env`, audit log, bridge state. |
| `OMP_DECK_DRAFTS_ROOT` | `<dataDir>/drafts` | yes | Directory of per-session draft JSON files (one file per session). |
| `OMP_DECK_WEB_DIST` | auto-detected | yes | Static web bundle dir. Shipped prod/dev containers set it to `""` (explicit empty → serving disabled, no fallback), so the server serves no static dist and Vite owns the web half. |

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

Read by the omp SDK directly from `process.env`. The deck Settings UI shows
them masked; reveal requires a loopback request.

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
