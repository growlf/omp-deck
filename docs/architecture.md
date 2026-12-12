# Architecture

## High level

```
Browser tabs (prod: Bun server :8788 + Vite :5173 · dev container: server :8789 + Vite :5174)
   │  WS frames (subscribe / prompt / abort) + REST control plane
   ▼
Bun server  (apps/server)
   ├─ AgentBridge interface
   │   └─ InProcessAgentBridge → @oh-my-pi/pi-coding-agent SDK
   │       └─ Map<sessionId, AgentSession>
   ├─ Hono REST router  /api/{health, sessions, tasks, routines, inbox,
   │                         settings, models, marketplace, bridges, slash-commands, fs}
   ├─ Bun.serve WebSocket hub  /ws
   ├─ BroadcastBus (non-session frames: tasks_changed)
   ├─ MarketplaceService (lazy SDK MarketplaceManager wrapper)
   ├─ BridgeSupervisor (telegram and future messaging bridges)
   ├─ Routines runner (croner)
   └─ Static file serving for the built web bundle (only when OMP_DECK_WEB_DIST resolves — Vite owns the web half)
```

```
apps/bridges/telegram (standalone Bun process — only when started)
   ├─ Long-poll Telegram API
   ├─ Per-chat session map (SQLite)
   ├─ Deck REST + WS client (talks to the deck like any other client)
   └─ Supervised by the deck's BridgeSupervisor
```

## Workspaces

- **`apps/server`** — Bun + Hono backend. Embeds the omp SDK.
- **`apps/web`** — Vite + React + Tailwind frontend. Pure consumer of the WS
  event stream; reduces events into a structured `SessionUi` in
  `lib/reducer.ts`.
- **`apps/bridges/telegram`** — Standalone Bun process. Independent
  package, depends on `@omp-deck/protocol` for shared types.
- **`packages/protocol`** — Dep-free shared types (REST + WS frames + DB
  shapes). The contract layer.

## The `AgentBridge` interface

`apps/server/src/bridge/types.ts` defines the contract. Current impl is
`InProcessAgentBridge` which embeds the SDK in the same Bun process. A
future subprocess-per-session impl (`omp --mode rpc` over stdio) can drop in
behind the same interface — useful when you want crash isolation per session
or to run sessions on different machines.

Routes never import `@oh-my-pi/pi-coding-agent` directly. Everything
sessions-related flows through `AgentBridge` or `SessionHandle`.

## Frame model

The WS hub maintains:

- **Per-connection subscriptions** — `Set<sessionId>` per WS. Used to
  forward `session_event` frames + per-session bridge frames (UI dialog,
  plan-mode).
- **A global connection set** — `Set<ServerWebSocket>`. Used for broadcast
  frames (`tasks_changed`, `skills_changed`, `kb_changed`, `heartbeat`,
  `notification`) sent to every open client.

The `BroadcastBus` singleton (`apps/server/src/broadcast-bus.ts`) is the
producer side. Routes (`routes-tasks.ts`, `routes-skills.ts`, …) and deck
slash commands (`deck-slash-commands.ts`) call
`broadcastBus.broadcast(frame)`. The hub subscribes once at construction
and relays to every open connection.

## Synthetic events

"Synthetic" event flavors flow over the same WS as the SDK's own events,
dispatched by the deck-side bridge code so the UI can react without
custom plumbing per feature:

- **`context_usage`** — emitted after every turn-end or compaction so the
  context indicator updates without a re-snapshot.
- **`session_updated`** — emitted after `session.setModel()` so the chat
  header's model label flips immediately.
- **`todo_phases_set`** — emitted after every `todo_write` tool result so
  the Inspector TodoPanel reflects intra-turn changes (the SDK's own
  `todo_reminder` only fires on reminder ticks — typically at turn
  boundaries — leaving the panel stale between cycles).
- **`prompt_queued`** + **`queue_state`** — emitted by the bridge's shadow
  queue when the user sends a prompt while streaming. `queue_state`
  re-broadcasts the canonical queue after every queue mutation (queue,
  cancel, edit, drain) so clients replace `queuedPrompts` wholesale.
- **`plan_mode_changed`**, **`plan_proposed`**, **`plan_proposal_resolved`**
  — plan-mode lifecycle. Pending proposals are replayed to late
  subscribers so a page reload during approval re-renders the card.
- **`ext_ui_dialog_open`** + **`ext_ui_dialog_cancel`** — `ask` tool +
  arbitrary `ctx.ui.*` extension calls. Replayed to late subscribers
  similarly.
- **`message_start` with `synthetic: true`** — emitted by both the SDK
  slash dispatcher and the deck slash dispatcher to inject the user's
  typed command + the handler's output into the transcript. The reducer
  ingests these as regular messages; the UI shows a `SYNTHETIC` badge.

The reducer (`apps/web/src/lib/reducer.ts`) handles each from a single
union case. No special protocol fork.

## Database

SQLite via Bun's built-in `bun:sqlite`. WAL mode, foreign keys on.

Schema lives in `apps/server/src/db/migrations/*.sql`. Migrations are
filename-sorted and applied at boot; a `schema_migrations` table records
which ones have been applied.

Tables:

- `schema_migrations` — applied migrations.
- `task_states` — kanban columns. Configurable.
- `tasks` — backlog/active/blocked/done items. `display_id` for human IDs (`T-1`, ...).
- `inbox_items` — quick captures + promote-to-task records.
- `routines` — cron / webhook / manual / event routine definitions (V0 single-action + V1 multi-step pipelines via `spec_yaml`).
- `routine_runs` — per-run history with status, duration, total cost.
- `routine_step_runs` — per-step records inside a V1 run (stdout / stderr excerpts, JSON output, model, tokens, cost, retry attempt).
- `routine_state` — cross-run persistent state per routine, addressable from the templating engine.
- `bridge_state` — supervised bridge process records (currently Telegram).
- `env_settings` — masked secret store backing Settings → Env (atomic writes paired with `env-audit.log`).
- `sequences` — monotonic counters (currently just `tasks`).

On first boot against an empty `tasks` table the deck seeds a single
"Welcome to omp-deck" backlog task — see `apps/server/src/db/index.ts`
`seedWelcomeTaskIfEmpty`.

## Theming

CSS custom properties on `<html data-theme="…">`. Tailwind reads each
color token through `rgb(var(--token) / <alpha-value>)`. An inline script
in `apps/web/index.html`'s `<head>` applies the saved theme **before**
React mounts to avoid flash-of-default. Full reference in
[docs/themes.md](./themes.md).

## Stores

The web frontend uses Zustand (`apps/web/src/lib/store.ts`) as the single
source of truth for sessions, WS connection, workspace metadata, and the
`tasksChangeCounter` that drives live kanban refreshes.

The TasksView, RoutinesView, and InboxView own their own local fetches and
caches — they subscribe to relevant change counters or refetch on mount.
Chat is fully store-driven because it needs cross-session state.

## Build outputs

- `apps/web/dist/` — static bundle, served by the deck server only when
  `OMP_DECK_WEB_DIST` resolves to it. The shipped prod and dev containers
  serve no dist: Vite owns the web half (prod `5173`, dev `5174`), so the
  containers set `OMP_DECK_WEB_DIST=""` — an explicit empty value is
  authoritative and disables dist serving entirely (no fallback to the
  cwd-relative layouts) — and the server shows its landing stub.
- `apps/server/dist/` — bundled server (`bun build --target=bun`). Not used
  by the shipped containers: prod runs `bun run serve` (server + Vite) and
  dev runs `bun run dev` (`bun --hot` + Vite HMR, bind-mounted repo). They
  are the supported workflows; no dist is built or baked into the image.

## Where omp lives

The SDK package is `@oh-my-pi/pi-coding-agent`, pinned in
`apps/server/package.json`. The deck reads from:

- `~/.omp/agent/` (or `PI_CODING_AGENT_DIR`) — sessions JSONL, auth.db,
  marketplaces.json, installed_plugins.json. **Persistent via the whole-home
  read-write bind-mount** (the `$HOME` at the same path — sessions, blobs,
  agent.db, WAL/shm, skills, plugins — all live). The SDK resolves its own dir;
  the deck reads those mounts live.
- The SDK's in-process `ModelRegistry`, `SessionManager`, `Settings`,
  `MarketplaceManager`, `BUILTIN_SLASH_COMMANDS_INTERNAL`,
  `ACP_BUILTIN_SLASH_COMMANDS`, and friends.

The deck never re-derives state the SDK already knows about — it calls
through.
