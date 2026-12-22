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

**A knowledge base over your own markdown.** Point `/kb` at the markdown wiki you already keep — the KB lives at `~/kb`, the same path the CLI reads and writes. The deck and the agent read/write the same markdown. Tree, viewer, editor, Obsidian-style force-directed graph, full-text search, `[[wikilink]]` resolution + create-on-click. Long-term memory that's plaintext-portable and outlives any agent session.

**Routines.** Multi-step pipelines on a cron, webhook, manual, or event trigger — author them visually on a node canvas, or in YAML if you're that kind of person. Ships with a `daily-briefing` template that wakes up, reads your kanban + inbox, and writes you a one-card morning summary back to the inbox. Build your own from there.

**A messaging bridge to your phone.** Telegram now (Slack / Discord / Matrix on the roadmap). DM the agent from anywhere; replies stream live via `editMessageText`. Allowlist-gated so only you (and whoever you invite) can drive it.

**Multi-session.** The chat sidebar lists every session you have open, plus the persisted ones you can resume. Each gets its own kanban scope, its own model, its own queued prompts. Switch between them without losing place.

**A marketplace.** Browse, install, and uninstall skills/plugins/MCPs over the SDK's plugin format. Empty state seeds with `anthropics/claude-plugins-official` so you're never staring at an empty page.

**Settings that respect your `.env`.** Provider API keys, host/port, data dirs — all manageable from a UI with masked secrets, an audit log, and atomic writes. Hot-applied where possible.

**Three themes.** Paper (warm cream + rust accent, engineer's-notebook aesthetic), Slate (dark), Horizon (purple-ink dark). FOUC-free swap — pick one and refresh-proof it.

## Quickstart

### From source (recommended)

You don't need the `omp` CLI installed separately — the deck bundles the agent SDK in-process.

**Prerequisites:** [Bun](https://bun.sh) ≥ 1.3.14 on your `PATH` (host-side).

**Production — the direct install, one command (recommended):**

```sh
git clone https://github.com/growlf/omp-deck.git
cd omp-deck
bun install
bash Start-OMP-Deck.sh          # start — detached (log + pidfile in the data dir)
```

Open <http://127.0.0.1:8788> — the deck serves the web UI and the API on port `8788` (default; `OMP_DECK_PORT` overrides). Default host binding is loopback (`127.0.0.1`; override `OMP_DECK_HOST`) — keep the default for single-user machines; anything beyond loopback needs `OMP_DECK_AUTH_PASSWORD` at the same time (or front it with a proxy / SSH tunnel that enforces auth). State lives in `~/.omp-deck/` (override `OMP_DECK_DATA_DIR`): `deck.db`, `uploads/`, the managed `.env`, the server log and pidfile. The deck reads/writes the same agent data as the CLI — `~/.omp/agent` (hooks, extensions, `AGENTS.md`, `models.yml`, `config.yml`, `omp-web/`, sessions, skills, plugins, marketplaces) and `~/kb` — the deck is a web-reflection of the CLI, one process tree.

**Foreground** (run in the terminal, Ctrl+C to stop): `bash Start-OMP-Deck.sh foreground` — or `node bin/omp-deck.mjs` directly.

**Stop / status / logs:** `bash Start-OMP-Deck.sh stop` · `... status` · `... logs`.

**Authenticate (one-time, in the deck UI):**

- **Claude Pro / Max, ChatGPT Plus / Pro, or any subscription provider** → Settings → Providers → click *Sign in*. Browser OAuth flow handles the rest. Token stored in `~/.omp/agent/auth.db`.
- **Anthropic / OpenAI / OpenRouter / Google / etc. API key** → Settings → Env → paste the key. Saved to the deck-managed `.env` (never logged in clear text).

That's it — pick a model in the chat surface and send a prompt.

Other configuration: plain environment variables — host, port, data dir, KB root, workspaces, log level. The managed `.env` is created on first boot inside the data dir; everything is also settable from the UI (Settings → Env). See [docs/configuration.md](./docs/configuration.md).

> **npm install** — the `omp-deck` package is **not published yet** (`npm view omp-deck` 404s). `bin/omp-deck.mjs` in the clone is the same shim — `node bin/omp-deck.mjs` runs the identical runtime. Once it is published, `npm install -g omp-deck && omp-deck` is the same path with no container: state in `~/.omp-deck/` (override `OMP_DECK_DATA_DIR`), agent data in `~/.omp/agent/`.

### From source

**Production** — the direct install, same as the quickstart above. Prod config is never auto-created: the agent dir must exist or the launcher fails loudly; only managed state (the data dir) is auto-created at start.

**Development** — direct, on the host. All development happens in a git worktree, never the primary checkout (see [CONTRIBUTING.md → Worktree-first development](./CONTRIBUTING.md#worktree-first-development)):

```sh
git worktree add .wt/<branch> <branch>
cd .wt/<branch>
bun install
bun run dev          # server (bun --hot) + web (Vite), host-side
```

Open <http://127.0.0.1:5173> — web (Vite) on `5173`, API server on `8788` (host loopback). Development runs against the same `~/.omp` agent store and `~/kb` you actually use — this is the same tree the production deck reads; nothing is isolated from prod. Use the launcher (`bash Start-OMP-Deck.sh foreground`) for a quick host run, or `bun run dev` for live-reload development.
Stop with `Ctrl+C` (foreground `bun run dev`), or stop the launcher-run server with `bash Start-OMP-Deck.sh stop`.

**Docker (optional)** — the container path is kept as an explicit alternative, not the default. `bash Start-OMP-Deck.sh start dev` (dev stack: read-only prod-store mirrors + `./.deck-dev/...` workspace) and `bash Start-OMP-Deck.sh start prod` (the owner's `$HOME` mounted RW + SSL + managed state) bring those stacks up. It is not the recommended path — the direct install is the one that keeps the deck and the CLI on the same home.

Updates run **host-side** — the launcher is a shell script and a Node shim, nothing to rebuild; the server reads the environment fresh per boot. Re-`bun install` after a `git pull` (or `bun add <pkg>`):

```sh
git pull
bun install
```

The production Dockerfile (oven/bun base, glibc-compatible) and container
deployment patterns are documented in [docs/deployment.md](./docs/deployment.md)
(optional — the direct install is the recommended path).
For the full step-by-step (Bun install, optional `omp` CLI, auth alternatives),
see [docs/install.md](./docs/install.md).

## How it compares

omp + omp-deck is one slice of a busy space. The neighbors:

|                                | **omp + omp-deck**                                                                | **[Claude Code](https://github.com/anthropics/claude-code)** | **[Hermes Agent](https://github.com/NousResearch/hermes-agent)** | **[OpenClaw](https://github.com/openclaw/openclaw)**                       |
|--------------------------------|-----------------------------------------------------------------------------------|--------------------------------------------------------------|------------------------------------------------------------------|----------------------------------------------------------------------------|
| Form factor                    | Terminal TUI (omp) + web cockpit (omp-deck)                                       | Terminal CLI / IDE plugin                                    | Terminal TUI + multi-channel gateway                             | Daemon + multi-channel gateway                                             |
| Model support                  | Anthropic, OpenAI, Google AI / Vertex, OpenRouter, Ollama, llama.cpp, LM Studio, any OpenAI-compatible | Anthropic Claude only                                        | Model-agnostic (Nous Portal, OpenRouter, NIM, …)                 | Model-agnostic (profiles in `openclaw.json`, w/ fallback chain)            |
| Hosting                        | Self-hosted Bun process — direct install (host binding `127.0.0.1` loopback-only by default; `OMP_DECK_HOST=0.0.0.0` to expose it; Docker kept as an optional alternative) | Anthropic-hosted CLI                                         | Local / Docker / SSH / Modal / Daytona / Vercel Sandbox          | Self-hosted on owned host (Mac mini, VPS)                                  |
| Kanban / task board            | Built-in, WS-synced, `T-N` display IDs                                            | —                                                            | —                                                                | —                                                                          |
| Plan mode                      | Shift+Tab / `/plan` → propose → approve/edit/reject before execution              | TUI plan-mode equivalent                                     | —                                                                | —                                                                          |
| Routines / scheduled work      | Multi-step pipelines + visual canvas + per-step observability                     | —                                                            | —                                                                | Heartbeat scheduler (~30 min)                                              |
| Knowledge base                 | `/kb` cockpit over local markdown wiki + graph + backlinks                        | —                                                            | "Deepening user model" (internal, not a markdown wiki)           | —                                                                          |
| Inbox + promote-to-task        | Built-in                                                                          | —                                                            | —                                                                | —                                                                          |
| Messenger bridges              | Telegram (Slack / Discord / Matrix on the roadmap)                                | —                                                            | Telegram, Discord, Slack, WhatsApp, Signal                       | 20+ (WhatsApp, Telegram, Slack, Discord, iMessage, Matrix, Teams, …)       |
| License                        | MIT                                                                               | Proprietary                                                  | Open source                                                      | Open source                                                                |

The short version: **Claude Code** is the polished vendor experience for Claude. **Hermes** is the self-improving agent with serverless backends. **OpenClaw** lives wherever you message from. **omp + omp-deck** is the cockpit shape — a model-agnostic coding agent with a web surface for the work *around* the chat (kanban, routines, KB, inbox, plan-mode approval, messaging bridge).

## A few notes on running it

**It's not a hosted product.** You run it yourself, on your machine (or a VM you own). The direct install binds `127.0.0.1` by default — set `OMP_DECK_HOST=0.0.0.0` to expose it, and set `OMP_DECK_AUTH_PASSWORD` at the same time (or front it with Tailscale Serve, an SSH tunnel, or a reverse proxy with its own auth). See [docs/deployment.md](./docs/deployment.md) for the hardening checklist.

**It's not a replacement for `omp`.** It embeds the same SDK in-process and shares the same `~/.omp/agent` session + auth store. Run both — they coexist. The terminal is still where you'll do quick one-shots; the deck is where work sticks around.

**State is yours.** Tasks, inbox, routines, KB — all SQLite + plain markdown on disk. No telemetry. The deck never logs secret values, only redacted forms.

## Docs

- [Install](./docs/install.md) — fresh vs existing-omp install paths.
- [Configuration](./docs/configuration.md) — full env reference + restart semantics.
- [Deployment](./docs/deployment.md) — Tailscale, SSH-tunnel, hardening checklist.
- [Slash commands](./docs/slash-commands.md) — deck `/task` + `/plan`, SDK builtins, user/project markdown commands.
- [Marketplaces](./docs/marketplaces.md) — catalog seeding, install semantics, capability badges.
- [Skills](./docs/skills.md) — `/skills` view, plugin → skill hierarchy, scope semantics, REST surface.
- [Telegram bridge](./docs/telegram.md) — DM-driven agent from your phone.
- [Themes](./docs/themes.md) — Paper / Slate / Horizon / adding more.
- [Start command template](./docs/start-command-template.md) — define `/start` for auto-orientation.
- [Architecture](./docs/architecture.md) — workspace layout, frame model, synthetic events, theming.
- [TUI parity](./docs/tui-parity.md) — feature matrix vs the omp TUI.
- [Two-way TUI ↔ GUI bridge](./docs/plans/two-way-tui-gui-bridge.md) — design accepted 2026-12-19; not yet shipped.
- [Contributing](./CONTRIBUTING.md) — dev loop, code quality, style.

## License

MIT. See [LICENSE](./LICENSE).
