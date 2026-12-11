# omp-deck

**A calmer place to drive your coding agent.**

The [`omp`](https://github.com/can1357/oh-my-pi) terminal agent is excellent at the actual coding. But terminals weren't built for everything that comes with running an agent for hours a day: keeping track of what it's working on, glancing at it from another room, picking up where it left off tomorrow, deciding whether to let it execute the thing it just proposed.

pi is known for its flexibility and omp applies some opinions on how to leverage it more effectively. omp-deck is best understood as a web interface for omp with a small set of additional opinions applied on top of omp. 

> **Status:** v0.6.1 — cross-platform CI matrix, Linux container builds and boots, Mac/Linux launcher. See [CHANGELOG.md](./CHANGELOG.md).

![omp-deck chat surface — live tool calls + orientation summary](./docs/screenshots/00-hero-chat-paper.png)

<details>
<summary>More screenshots</summary>

| | |
|---|---|
| ![Kanban](./docs/screenshots/01-kanban-paper.png) | ![Marketplace](./docs/screenshots/03-marketplace-slate.png) |
| Kanban with `T-N` display IDs (paper theme) | Marketplace browser populated with `anthropics/claude-plugins-official` (slate theme) |
| ![Appearance settings](./docs/screenshots/04-settings-appearance-slate.png) | ![Messaging settings](./docs/screenshots/05-settings-messaging-slate.png) |
| Settings → Appearance theme cards | Settings → Messaging with the Telegram bridge supervisor |
| ![Routines builder](./docs/screenshots/06-routines-builder-paper.png) | ![Routines canvas](./docs/screenshots/06-routines-canvas-paper.png) |
| V1 routines builder editing `daily-briefing` in form mode | The same routine in canvas mode — every step is a node |

</details>

## Who this is for

You're already running an agent. You've felt the friction of trying to:

- **Track what it's actually doing for you** as a body of work, not a scroll of terminal output that ends at `Ctrl+L`.
- **Ask it something from somewhere that isn't your laptop** such as the couch, a walk, bed.
- **Decide carefully** when it's about to do something big, instead of trusting it on the first try.
- **Capture an idea or a bug** without breaking your current focus.
- **Have it remember things** across sessions without you stuffing context windows by hand.

omp-deck is the cockpit that holds all of that. The chat surface stays at parity with the terminal,  but everything *around* the chat is built for the rest of the work.

## What you get

**A kanban that's actually yours.** Backlog → Active → Done columns with drag-and-drop. Tasks get `T-N` display IDs you can refer to in conversation (`/task done T-32`). The agent can mutate the board too — its work becomes visible without you doing the bookkeeping.

**Plan mode** — Shift+Tab in the composer (or `/plan`) flips the active session into read-only-with-resolve mode. The agent investigates, drafts a plan, and surfaces it for your approval. Edit before approving, reject if it's wrong, or hit Approve and watch it execute with full tools restored. Borrowed verbatim from the TUI; brought to where the rest of your workflow lives.

**An inbox you can dump into.** Scratch ideas, bug reports, decisions to revisit. One-click promote to task when the dust settles. No mental context-switch from current work.

**A knowledge base over your own markdown.** Point `/kb` at the markdown wiki you already keep — the prod compose stack bind-mounts `./kb` into the container by default (set `OMP_DECK_KB_HOST` to override); the dev stack mounts the same real `./kb` READ-ONLY (set `OMP_DECK_KB_HOST` to override). The deck and the agent read/write the same markdown. Tree, viewer, editor, Obsidian-style force-directed graph, full-text search, `[[wikilink]]` resolution + create-on-click. Long-term memory that's plaintext-portable and outlives any agent session.

**Routines.** Multi-step pipelines on a cron, webhook, manual, or event trigger — author them visually on a node canvas, or in YAML if you're that kind of person. Ships with a `daily-briefing` template that wakes up, reads your kanban + inbox, and writes you a one-card morning summary back to the inbox. Build your own from there.

**A messaging bridge to your phone.** Telegram now (Slack / Discord / Matrix on the roadmap). DM the agent from anywhere; replies stream live via `editMessageText`. Allowlist-gated so only you (and whoever you invite) can drive it.

**Multi-session.** The chat sidebar lists every session you have open, plus the persisted ones you can resume. Each gets its own kanban scope, its own model, its own queued prompts. Switch between them without losing place.

**A marketplace.** Browse, install, and uninstall skills/plugins/MCPs over the SDK's plugin format. Empty state seeds with `anthropics/claude-plugins-official` so you're never staring at an empty page.

**Settings that respect your `.env`.** Provider API keys, host/port, data dirs — all manageable from a UI with masked secrets, an audit log, and atomic writes. Hot-applied where possible.

**Three themes.** Paper (warm cream + rust accent, engineer's-notebook aesthetic), Slate (dark), Horizon (purple-ink dark). FOUC-free swap — pick one and refresh-proof it.

## Quickstart

### Global install (recommended)

You don't need the `omp` CLI installed separately — the deck bundles the agent SDK in-process.

**Prerequisites:** [Bun](https://bun.sh) ≥ 1.3.14 on your `PATH`, plus Node ≥ 18 (for `npm install` itself).

```sh
npm install -g omp-deck
omp-deck
```

Boots on <http://127.0.0.1:8788> — open it in your browser. On first run, the deck creates `~/.omp/agent/` from scratch and installs starter skills + extensions; its own state lives in `~/.config/omp-deck/` (override with `OMP_DECK_DATA_DIR`). If you already use `omp` in a terminal on this machine, your existing `~/.omp/agent` is picked up automatically — no re-auth.

**Authenticate (one-time, in the deck UI):**

- **Claude Pro / Max, ChatGPT Plus / Pro, or any subscription provider** → Settings → Providers → click *Sign in*. Browser OAuth flow handles the rest. Token stored in `~/.omp/agent/auth.db`.
- **Anthropic / OpenAI / OpenRouter / Google / etc. API key** → Settings → Env → paste the key. Saved to the deck-managed `.env` (never logged in clear text).

That's it — pick a model in the chat surface and send a prompt.

Other env knobs: `OMP_DECK_PORT`, `OMP_DECK_HOST`, `OMP_DECK_DB_PATH`, `OMP_DECK_UPLOADS_ROOT` — see [docs/configuration.md](./docs/configuration.md). Prefer to skip the global install? `bunx omp-deck` works too (same package, no PATH pollution).

### From source

**Production** — one command (binds the host network directly; **no `ports:` publishing** — see below):

```sh
git clone https://github.com/bjb2/omp-deck.git
cd omp-deck
docker compose up -d --build
```

Open <http://127.0.0.1:5173> — web (Vite) on `5173`, API server on `8788` (both served on the host via host networking — **no ports published**). Prod binds `127.0.0.1` by default — set `OMP_DECK_HOST=0.0.0.0` to expose it beyond loopback, and set `OMP_DECK_AUTH_PASSWORD` at the same time (or front it with a proxy/SSH tunnel that enforces auth). The optional gate serves a sign-in page at `/login` and rate-limits failed logins; the server logs a loud warning when it is unprotected. Defaults:
the whole `~/.omp/agent` dir is mounted **read-only** at `~/.omp/agent` — the
full SDK surface (hooks, extensions, `AGENTS.md`, `models.yml`, `config.yml`,
`omp-web/`, runtime caches) is visible to the container but never written to.
Explicit read-write overlays mount a handful of real subdirectories over that
base: `./skills` (your skills library), `./agent/{agents,commands,sessions,blobs}`
(the SDK's session/agent dirs), `./agent/agent.db` (+ `-shm`/`-wal` sidecars —
your provider credentials), `./plugins` (installed plugins — RW so the deck
can add/remove), `./plugins/marketplaces.json`, `./kb` (markdown root),
`./data` (SQLite + managed state — the container's `/data/omp-deck/.env` is
the deck's managed state), `./workspace` (agent working dir). `./Projects` +
`./Documents`/`./Downloads`/`./Pictures` are mapped read-write (the agent edits
them; the workspace picker still browses them to pin individual projects). `./apps/web/ssl` is mapped read-only
(TLS certs). Copy
`.env.example` to `.env` (gitignored; `.env.example` is committed) to
override the host bind-mounts (`OMP_DECK_AGENT_DIR_HOST`, `OMP_DECK_KB_HOST`,
`OMP_DECK_DATA`, `OMP_DECK_PROJECTS_BASE_DIR`, `OMP_DECK_WORKSPACE`,
`OMP_DECK_SKILLS_HOST`, `OMP_DECK_AGENTS_HOST`, `OMP_DECK_COMMANDS_HOST`,
`OMP_DECK_SESSIONS_HOST`, `OMP_DECK_BLOBS_HOST`, `OMP_DECK_AGENT_DB_HOST`,
`OMP_DECK_MODELS_YML_HOST`, `OMP_DECK_CONFIG_YML_HOST`,
`OMP_DECK_EXTENSION_HOST`/`OMP_DECK_EXTENSION_CONTAINER_PATH`,
`OMP_DECK_PLUGINS_HOST`, `OMP_DECK_MARKETPLACES_HOST`,
`OMP_DECK_SSL_DIR_HOST`, `OMP_DECK_DOCS_HOST`, `OMP_DECK_DOWNLOADS_HOST`,
`OMP_DECK_PICTURES_HOST`) and the provider keys.
Ports and log level are hardcoded in `docker-compose.yml` (`8788`/`5173`, `info`). The host binding is env-configurable via `OMP_DECK_HOST` (default `127.0.0.1` — loopback only) and is not published — host networking means the server binds directly to host interfaces.
Prod config files are never auto-created — the whole-dir base (`./agent`) and
`agent.db` (+ sidecars) must exist or the launcher fails loudly with the var
to set; only managed state (`./data`, `./workspace`, `./.deck-dev/`, empty
shm/wal sidecars) is auto-created at start.

**Development** — the dev service runs **only in a docker stack**, never on
the host bare. All development happens in a git worktree, never the primary
checkout (see [CONTRIBUTING.md → Worktree-first development](./CONTRIBUTING.md#worktree-first-development)). Surgical source mounts (`apps/`, `packages/`, root manifests, host-installed `node_modules/` — no repo root, no `.git`, no root `.env`) land the host tree, so host edits land live with bun --hot + Vite HMR while the environment stays exactly what production runs:

```sh
bash Start-OMP-Deck.sh    # Windows: double-click Start-OMP-Deck.cmd
```

Open <http://127.0.0.1:5174> — web (Vite) on `5174`, API server on `8789` (both on the host loopback — `OMP_DECK_HOST=127.0.0.1`; still host networking, **no ports published**). Dev is fully isolated from production: own image (`omp-deck-dev`), own project (`omp-deck-dev`), and `data`/`agent`/`workspace` live under `./.deck-dev/` (configurable via `OMP_DECK_DEV_DATA_DIR`/`OMP_DECK_DEV_AGENT_DIR`/`OMP_DECK_DEV_WORKSPACE`) (dev-owned — **never prod's live data**, and never the prod `.env` — provider/telegram keys come from compose scrubs, never from prod). The real `./kb`, `./skills`, `./agent/{agents,commands,models.yml,config.yml}` are bind-mounted **read-only** (the deck can't write into them); the real agent stores are (`agent.db` + WAL etc.) are dev-owned copies under `./.deck-dev/agent/` (`agent.db` seeded once by the launcher from the prod store the first time the dev stack boots — never re-seeded). The dev stack mounts the manifests + host-installed node_modules + source trees only — `package.json`, `bun.lock`, `tsconfig.base.json`, `node_modules/`, `packages/`, `apps/` (no repo root, no `.git`, no root `.env`) — plus dev-owned `./.deck-dev/{data,workspace}` and the seeded-once `agent.db`; dev workspace is isolated (`./.deck-dev/workspace`, not prod's `./workspace`). Prod's `./kb`, `./data`, `./agent`, and the prod `.env` never reach the container. No HTTPS by default (unless dev certs exist under `apps/web/ssl/`, in which case Vite serves HTTPS), no ports published (host networking), no named shadow volumes.
Stop with `bash Start-OMP-Deck.sh stop`
(`stop` / `status` / `logs` subcommands too; Windows: `Start-OMP-Deck.cmd`).

Updates run **host-side** — the sources are mounted, so install and add
there. The dev service picks changes up live:

```sh
bun install
bun add <pkg>
```

For container-based deployment, the repo ships a `Dockerfile` (oven/bun base,
glibc-compatible); see [docs/deployment.md](./docs/deployment.md). For the
full step-by-step (Bun install, optional `omp` CLI, auth alternatives), see
[docs/install.md](./docs/install.md).

## How it compares

omp + omp-deck is one slice of a busy space. The neighbors:

|                                | **omp + omp-deck**                                                                | **[Claude Code](https://github.com/anthropics/claude-code)** | **[Hermes Agent](https://github.com/NousResearch/hermes-agent)** | **[OpenClaw](https://github.com/openclaw/openclaw)**                       |
|--------------------------------|-----------------------------------------------------------------------------------|--------------------------------------------------------------|------------------------------------------------------------------|----------------------------------------------------------------------------|
| Form factor                    | Terminal TUI (omp) + web cockpit (omp-deck)                                       | Terminal CLI / IDE plugin                                    | Terminal TUI + multi-channel gateway                             | Daemon + multi-channel gateway                                             |
| Model support                  | Anthropic, OpenAI, Google AI / Vertex, OpenRouter, Ollama, llama.cpp, LM Studio, any OpenAI-compatible | Anthropic Claude only                                        | Model-agnostic (Nous Portal, OpenRouter, NIM, …)                 | Model-agnostic (profiles in `openclaw.json`, w/ fallback chain)            |
| Hosting                        | Self-hosted Bun process (host networking; default host binding is `127.0.0.1` loopback-only — set `OMP_DECK_HOST=0.0.0.0` to expose it) | Anthropic-hosted CLI                                         | Local / Docker / SSH / Modal / Daytona / Vercel Sandbox          | Self-hosted on owned host (Mac mini, VPS)                                  |
| Kanban / task board            | Built-in, WS-synced, `T-N` display IDs                                            | —                                                            | —                                                                | —                                                                          |
| Plan mode                      | Shift+Tab / `/plan` → propose → approve/edit/reject before execution              | TUI plan-mode equivalent                                     | —                                                                | —                                                                          |
| Routines / scheduled work      | Multi-step pipelines + visual canvas + per-step observability                     | —                                                            | —                                                                | Heartbeat scheduler (~30 min)                                              |
| Knowledge base                 | `/kb` cockpit over local markdown wiki + graph + backlinks                        | —                                                            | "Deepening user model" (internal, not a markdown wiki)           | —                                                                          |
| Inbox + promote-to-task        | Built-in                                                                          | —                                                            | —                                                                | —                                                                          |
| Messenger bridges              | Telegram (Slack / Discord / Matrix on the roadmap)                                | —                                                            | Telegram, Discord, Slack, WhatsApp, Signal                       | 20+ (WhatsApp, Telegram, Slack, Discord, iMessage, Matrix, Teams, …)       |
| License                        | MIT                                                                               | Proprietary                                                  | Open source                                                      | Open source                                                                |

The short version: **Claude Code** is the polished vendor experience for Claude. **Hermes** is the self-improving agent with serverless backends. **OpenClaw** lives wherever you message from. **omp + omp-deck** is the cockpit shape — a model-agnostic coding agent with a web surface for the work *around* the chat (kanban, routines, KB, inbox, plan-mode approval, messaging bridge).

## A few notes on running it

**It's not a hosted product.** You run it yourself, on your machine or in a VM you own. Prod binds `127.0.0.1` by default (host networking — no ports published) — set `OMP_DECK_HOST=0.0.0.0` to expose it, and set `OMP_DECK_AUTH_PASSWORD` at the same time (or front it with Tailscale Serve, an SSH tunnel, or a reverse proxy with its own auth). See [docs/deployment.md](./docs/deployment.md) for the hardening checklist.

**It's not a replacement for `omp`.** It embeds the same SDK in-process and shares the same `~/.omp/agent` session + auth store. Run both — they coexist. The terminal is still where you'll do quick one-shots; the deck is where work sticks around.

**State is yours.** Tasks, inbox, routines, KB — all SQLite + plain markdown on disk. No telemetry. The deck never logs secret values, only redacted forms.

## Docs

- [Install](./docs/install.md) — fresh vs existing-omp install paths.
- [Configuration](./docs/configuration.md) — full env reference + restart semantics.
- [Deployment](./docs/deployment.md) — Tailscale, Docker, SSH-tunnel, hardening checklist.
- [Slash commands](./docs/slash-commands.md) — deck `/task` + `/plan`, SDK builtins, user/project markdown commands.
- [Marketplaces](./docs/marketplaces.md) — catalog seeding, install semantics, capability badges.
- [Skills](./docs/skills.md) — `/skills` view, plugin → skill hierarchy, scope semantics, REST surface.
- [Telegram bridge](./docs/telegram.md) — DM-driven agent from your phone.
- [Themes](./docs/themes.md) — Paper / Slate / Horizon / adding more.
- [Start command template](./docs/start-command-template.md) — define `/start` for auto-orientation.
- [Architecture](./docs/architecture.md) — workspace layout, frame model, synthetic events, theming.
- [TUI parity](./docs/tui-parity.md) — feature matrix vs the omp TUI.
- [Contributing](./CONTRIBUTING.md) — dev loop, code quality, style.

## License

MIT. See [LICENSE](./LICENSE).
