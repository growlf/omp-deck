# Two-way TUI ↔ GUI bridge — design

Status: **design — not yet shipped.** No code in this plan is implemented as of 2026-12-19. This file is the record of what was determined and agreed (2026-12-19). It is the source of truth for the feature; the code it describes lands in a later branch.

Related: [deck-server-direct-install.md](./deck-server-direct-install.md) (direct install — the default posture this bridge assumes), [configuration.md](../configuration.md) (managed `.env`, `OMP_DECK_API_BASE`), `apps/server/src/routes.ts` (session creation), `apps/server/src/ws.ts` + `apps/server/src/bridge/` (WS hub + bridges), `packages/protocol` (frame model).

## The problem

The deck is a GUI over the same agent state the CLI uses. The CLI and the GUI should be able to see each other:

- **GUI-first (today):** you create a session in the GUI; the GUI streams its events live. TUI sessions are invisible to the GUI — they run in another process tree and share only the agent home, not the deck.
- **TUI-first (the gap):** you are in the `omp` TUI; you want the deck to know about work you are doing — spawn a session in the GUI, watch it live, or get notified when it is done. And the GUI should be able to create a session on the fly that the TUI watches live.

A TUI session today cannot write to the deck safely: the maintenance-gate starter extension nudges **deck-spawned** sessions to capture state via `curl` (POST `/api/inbox`, POST/PATCH `/api/tasks`, POST/PUT `/api/kb/file`), but a TUI session does not have those starter skills or the shim. The `DEFAULT_PRELUDE` orientation nudge documents the same endpoints, but that is again a deck-session concern.

## What plannotator does (reference pattern)

Plannotator is a browser review layer over agent sessions, and the closest reference for the interaction shape:

- A **browser layer** opened by a tool; the tool returns at once and the reviewer's decision arrives **later, as a conversation message naming the session id** (`pn-...`). Nothing blocks the TUI.
- Sessions live on a **random local port**; live ones expose `POST`/`PATCH`/`DELETE /api/external-annotations` plus an SSE stream (`/api/external-annotations/stream`) for live updates.
- The **Inbox** is one local window per machine: non-blocking messages and questions; replies arrive in the session.
- **Copy agent instructions** puts the full contract (the correct base URL) on the clipboard for the agent that will consume it.

The essence: a local browser surface, session-scoped, with a late-arriving decision that lands back in the conversation — not a synchronous API call. The deck should mirror that shape, not the synchronous request/response shape of `POST /api/sessions`.

## Deck primitives that already exist

The deck has everything the basic two-way flow needs; nothing about it is new except the orchestration:

- **Session creation:** `POST /api/sessions` (`apps/server/src/routes.ts`) accepts `{cwd?, model?, resumeFromPath?, external?, suppressAutoStart?}`. Fresh-session verification calls `getSession(handle.sessionId)` and fails with 502 if the session cannot be found after start (a safe failure). There is a soft warning on primary-checkout creation and an audit event.
- **Live streaming:** `/ws` (gated by session cookie like the REST plane) — per-connection subscriptions (`Set<sessionId>` of subscribed sessions + a global connection set), `WsHub` with a 5 s heartbeat, and a shared `BroadcastBus` singleton for non-session frames (tasks_changed, skills_changed, kb_changed, memory_changed, models_changed, routine_run_*, notification, oauth_*).
- **Session-event frames:** `packages/protocol` — `ClientFrame` (`ping`, `subscribe`, `unsubscribe`, `prompt`, `abort`, `clear_queue`, `cancel_queued`, `edit_queued`, `ext_ui_dialog_response`, `set_plan_mode`, `plan_response`) and `ServerFrame` (`hello`, `pong`, `subscribed`, `session_event`, `session_disposed`, `tasks_changed`, `skills_changed`, `kb_changed`, `memory_changed`, `oauth_*`, `models_changed`, `routine_run_*`, `ext_ui_dialog_open/cancel`, `plan_mode_changed`, `plan_proposed`, `plan_proposal_resolved`, `heartbeat`, `notification`, `error`). Session-event types (~1611–1730) cover the live stream.
- **Extension UI round-trip:** `apps/server/src/bridge/ext-ui-bridge.ts` — per-session `ExtensionUIBridge` (select / editor / confirm / input); pending dialogs are buffered so late subscribers see them; resolved by the `ext_ui_dialog_response` frame or cancel.
- **In-process bridge:** `apps/server/src/bridge/in-process.ts` — `InProcessAgentBridge` (the default; the SDK session lives in the deck's process). A subprocess-per-session bridge is the future shape.

`OMP_DECK_API_BASE` (default `http://127.0.0.1:8788`, env-schema.ts) is the base URL standalone bridge processes already use; `http://127.0.0.1:8788/api` is the documented path in `DEFAULT_PRELUDE`.

## The two-way flow (accepted 2026-12-19)

### Direction 1 — TUI creates a GUI session (session-on-the-fly)

The direct equivalent of the GUI's `createSession`:

1. The TUI-side skill (**deck-create-session**) calls `POST /api/sessions` with `{cwd: <the TUI's cwd>}`. The deck creates and starts the session and verifies it (`getSession` → 502 on failure).
2. The skill returns the session id to the TUI; the TUI subscribes to that session over the WS and renders the stream live.

### Direction 2 — TUI learns the outcome (the reverse flow)

The GUI pushes a one-line completion summary back to the TUI:

1. A **deck-events extension** (user-side, in `~/.omp/agent/`) subscribes to per-session WS frames while the TUI session is active.
2. On session completion, it injects a one-line summary into the TUI via `pi.sendUserMessage`.

### Session-on-the-fly (GUI side)

The same creation path serves the reverse: the GUI can create a session that the TUI watches live, by subscribing to the same `session_event` stream. No new protocol — the basic flow needs no frame types beyond what exists today.

## What this deliberately does NOT do (yet)

- **Shared contexts.** The two surfaces run **two agent instances on the same home**, not one. The deck and the TUI each resolve their own `~/.omp/agent/`; that is fine — sessions and files are the shared state, not the agent process.
- **Plan/approval round-trip.** Frames exist (`plan_proposed`, `plan_proposal_resolved`, `plan_response`), but the decision channel for a TUI ↔ GUI plan approval is **deferred** — it needs its own design (a service-token-authenticated response path). Not in this plan.
- **A deck-side write path for TUI sessions.** TUI sessions keep writing via the deck's own endpoints only through the skill wrapper — not through the maintenance-gate curl nudges (those are deck-session-scoped).

## The service token (prerequisite — repo-side gate change)

The TUI must reach the deck **without** a browser session cookie. That needs a service token:

- `OMP_DECK_API_TOKEN` (or similar) in the env / managed `.env`.
- The gate change is **repo-side** (prerequisite, not part of this design): the deck must accept a token on `/api/*` and `/ws` in place of the session cookie. The WS ticket flow for external clients needs to be decided (a short-lived subscription token is the plannotator-style shape). Until that lands, TUI-side flows are blocked — no bridge code can work yet.

## Shipping order (proposed)

1. **Service token** — repo-side gate change: `/api/*` + `/ws` accept an API token in lieu of the session cookie. This is the blocker for the whole feature.
2. **TUI-side skill pair** — `deck-create-session` (POST + return id) and `deck-observe` (subscribe + one-line summary). User-side, in `~/.omp/agent/skills/`.
3. **deck-events extension** — user-side; subscribes per-session, injects the one-line completion via `pi.sendUserMessage`.
4. **Verification** — a TUI-created session appears in the GUI sidebar and streams live; the TUI's completion summary arrives in the TUI; a second TUI session's events do not leak into another session's stream.

Plan/approval round-trip is a separate, later change. It is **not** part of this plan.

## Open questions (for the implementer)

- **Token TTL and storage.** Service token in the managed `.env` / environment; should it be rotated via the Settings → Env UI? Owner call.
- **WS auth for external clients.** One-time subscription ticket vs. long-lived token — the plannotator-style ticket is cleaner for a read-only observation path.
- **Completion-signal granularity.** Turn boundary vs. full session end — the one-line summary should fire on turn end, not only at session close.
- **Where the skills live.** User-side (`~/.omp/agent/skills/`) vs. shipped in-tree with the deck. The maintenance-gate starter skills are deck-spawned-only; the TUI-side pair should be user-side or shipped via the deck's own starter skills.
