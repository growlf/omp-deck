# Paired-test rollout — every feature gets at least one test that proves it works

Status: **SHIPPED** (2026-12-21). Layer A (bun test, ~14 files, ~200 tests) and Layer B (Playwright E2E, 3 specs, 7/7 green) are committed on `deck-server` in group C (`0488ce1d69`), swept into PR #32 — MERGED 2026-12-22 (squash `4d07a8f`). The durable rule lives in `~/.omp/agent/AGENTS.md` (line ~60). This file remains the source of truth for the design; the tests it describes are no longer pending.

Related: `docs/plans/2026-12-19-deck-server-handoff.md` (deck-server branch state + packaging rule), `docs/plans/two-way-tui-gui-bridge.md` (parallel plan, same pattern), `.github/workflows/ci.yml` (gates this rollout extends).

## Why

The deck has good coverage where the code is riskiest (auth/gate, env-store, routines runner internals, events, browser-prelude), but every feature/function should have **at least one test that validates it works** — in-process where reasonable, browser-level (Playwright) where a browser is what proves it. "As reasonable" is the bar: we test what a user experiences, not every internal helper.

## Two layers

### Layer A — bun test (in-process, no live host)

Mirrors the existing `routes-emit.test.ts` pattern (`buildApp = new Hono() + <router>`, `openDb` in a temp dir, `app.request(...)`, `waitFor` poll) for **tmpdir-openDb-backed** routes; **tmpdir fs-roots via env overrides** for fs-backed services and routes; services via their tmpdir roots; non-deck routine steps via `Bun.spawn` in a tmpdir; protocol schemas as a compact companion test; `ws.ts` fan-out via stub `ServerWebSocket`.

**Tier 1 — routes (risk-ranked, ~10 files, ~80-100 tests)**

| # | Route module | What the tests assert |
|---|---|---|
| 1 | `routes-routines.ts` | 12 routes, 0 route tests today: `GET /routines`, `POST /routines` (V1 YAML + V0 legacy), `GET/PATCH/DELETE /routines/:id`, `POST /routines/:id/run` (202), `GET /routines/:id/runs`, `GET /routines/:id/runs/:runId/steps`, `POST /routines/:id/webhook-secret/rotate` (V1 only, plaintext once, 409 if in use), `GET /routine-templates`, `POST /routine-templates/:slug`, `GET /routines/:id/metrics` — highest risk of any Tier-1 module |
| 2 | `routes-tasks.ts` | CRUD, move, states, reorder, `notifyTasksChanged` — higher-risk logic duplicated by routes-emit |
| 3 | `routes-hooks.ts` | `buildHooksRouter` (signed webhook dispatch, path-param signature check) + `hashSecretForStorage` — gap not in the enum, high-stakes (secret handling) |
| 4 | `routes-kb.ts` | tree/file/save/search/backlinks/status/init — fs-backed via `OMP_DECK_KB_ROOT` |
| 5 | `routes-memory.ts` | status/init/tree/file/search/promote — fs-backed via `OMP_DECK_MEMORY_ROOT` |
| 6 | `routes-settings.ts` | env GET/PATCH/reveal + `/server/restart` + `isLoopbackRequest` — security-sensitive (env reveal + restart); injected `restartServer` stub; env file in tmpdir; **never** call the real restart |
| 7 | `routes-orientation.ts` | prelude/start/maintenance-gate read+write — env-store mutation; tmpdir data dir |
| 8 | `routes-agents.ts` | fs CRUD over `~/.omp/agent/agents/` via `PI_CODING_AGENT_DIR` tmpdir override |
| 9 | `routes-skills.ts` | fs CRUD over native skills root — tmpdir agent dir |
| 10 | `routes-onboarding.ts` | state/complete/seed-kb-system — fs-backed via tmpdir kb root |

**Tier 1 also: services (2-3 files, ~20-30 tests)** — `skills-service.ts` + `agents-service.ts` (tmpdir agent dir via override); `marketplace-service.ts` **drop in favour of a route-level stub test** (SDK registry paths unverified).
**Excluded (trivial, already covered by route-level tests):** `routes-config-check.ts` (thin: `runConfigCheck`), `routes-cron.ts` (`buildUtilityRouter`, cron manifest — stateless). No test files for either today — intentionally deferred (ride any Tier-1 route test if a config read is asserted).

**Tier 2 — steps, protocol, ws (~10 files, ~30-40 tests)**

| # | File | What the tests assert |
|---|---|---|
| 1 | `routines/steps/transform.ts` | Pure `evaluate` — mirror `routines.test.ts` |
| 2 | `routines/steps/wait.ts` | Duration-0 success + abort path |
| 3 | `routines/steps/write.ts` | tmpdir fs relative-path resolve |
| 4 | `routines/steps/set_state.ts` | `saveState` → db (mirror `deck.test.ts`) |
| 5 | `routines/steps/run.ts` | `Bun.spawn(bash -lc)` echo-style abortable in tmpdir |
| 6 | `routines/steps/mcp.ts` | Placeholder 1-2 tests — **V1 STUB, always status `failed`** (error pointer to agent-step workaround, not a functional stub); assert failed status + error pointer |
| 7 | `routines/steps/http.ts` | Local `Bun.serve` fixture; assert **no-token on non-loopback** — the `isLoopback` block is `http.ts:45-49` (token + runId only for loopback) |
| 8 | `packages/protocol` schemas | ~1 companion file: minimal-valid + minimal-invalid for each step/trigger schema with gaps vs the existing `validate.test.ts` (~30+ tests: routine-spec, deck variants, malformed-spec rejections, webhook-missing-secret_env, layout cross-refs). **Not duplicating** validate.test.ts — cover the per-step schemas (agent/http/mcp/run/set_state/transform/wait/write) + trigger schemas (cron/event/manual/webhook) + KNOWN_TOOLS smoke — ~15-25 assertions; no fixture files |
| 9 | `ws.ts` | Fan-out: stub `ServerWebSocket` (capture `send(frame)`) + stub bridge with subscribe/snapshot — Hello/subscribed frame, double-subscribe dedup, unsubscribe teardown, broadcast fan-out via `broadcastBus` (proven template: `heartbeat.test.ts` stubBridge). **Do NOT** spawn a real WS server |

Services explicitly deferred: `bridge-supervisor.ts` + `bridge/in-process.ts` (real subprocess/SDK lifecycle); `marketplace-service.ts` service-level test (route test with stub covers it); `agent.ts` happy path (no injection seam — `Bun.spawn(["omp","-p",prompt])`; only error-path assertion or defer); `roadmap-service.ts` (existing tests — fold 1 assertion); `cron.ts` (stateless); `config-check.ts` (low — 1 assertion).

**Tier 3 — web views (3 files, ~15 tests) — smoke only, no DnD**

`renderToString` from `react-dom/server` (no jsdom, no vitest): `TasksView` / `RoutinesView` / `ChatView` with router wrapper + stub stores. Views using `@xyflow/react` / `react-force-graph-2d` are **not** renderToString-safe — staying out. `useWorkspaces` adjacent logic can be folded in; `views/settings/workspaces/useWorkspaces.test.ts` already covers the logic.

**Count: ~25-30 files, ~150-200 tests. No live host touched.**

### Layer B — Playwright E2E (browser-level, on a dedicated test server)

`@playwright/test` + `webServer` against a **dedicated test server**, never the live prod server:

- **Port**: `18788` (fixed, reserved; isolated from prod 8788; fresh CI runner avoids races). A true ephemeral port is incompatible with `webServer.url` — drop it.
- **Server command**: `bun apps/server/src/index.ts` **does NOT serve the SPA from the repo root** — `resolveWebDist` cwd candidates (`public`, `../web/dist`, `../../apps/web/dist`, config.ts:52-58) all miss → `/` serves the landing stub and `/tasks` 404s. Correct: `OMP_DECK_WEB_DIST=<abs path to apps/web/dist> bun apps/server/src/index.ts` (explicit env, cross-platform), or `cd apps/server && bun src/index.ts` (candidates `../web/dist` hit). Launcher script on Windows.
- **Env** (shell prefix or launcher script — **both** must be set):
  - `OMP_DECK_DEV=1` — disables TLS → non-`Secure` cookies
  - `OMP_DECK_PORT=18788`, `OMP_DECK_HOST=127.0.0.1`
  - `OMP_DECK_DB_PATH=<tmpdir>/data/deck.db` — **what isolates the DB** (db, uploads, drafts)
  - `OMP_DECK_DATA_DIR=<tmpdir>` — **isolates only the onboarding flag + managed `.env`** (does **not** isolate the DB — both are required; this is a config footgun, not a knob)
  - `OMP_DECK_AUTH_PASSWORD=<test-pw>` — enables the login gate
- **Probe**: `webServer.url = http://127.0.0.1:18788/api/health` — the only unauthenticated path (`{ok:true,version,uptimeSecs}`, public regardless of gate).
- **`dist` build**: the server serves the **built SPA** (`config.webDist` → `serveStatic`), never the Vite dev server. With the env var set, `serveStatic` resolves under root, rejects `..` (403), and falls back to `index.html` for unmatched paths — `/tasks` renders the React app. Without it, `/` is the landing stub (`LANDING_HTML_TEMPLATE`) and everything else 404s. **Build the web app first** (`bun run build` — produces `apps/web/dist`).
- **Onboarding gate**: `OnboardingGate` (`router.tsx:39-41`) calls `GET /api/onboarding/state` once; if `needsOnboarding` it navigates (`replace`) to `state.configExists ? "/config-check" : "/onboarding"`. The composite reads **real host files** — providers via `getDeckAuthStorage` (`~/.omp/agent`), KB via `resolveKbRoot` (`~/kb`), start command via `readStartCommand` — so on any dev machine `configExists` is almost always true. The `.catch()` means an unreachable state endpoint does not block the app. **Fix**: `globalSetup` writes the flag `<OMP_DECK_DATA_DIR>/onboarding.json` (`{version: 1, completedAt: <iso-timestamp>}` — the shape `writeFlag` persists, `onboarding-state.ts:153-158`) — flag present → `needsOnboarding: false` → **no bounce**, the SPA renders `/tasks`. No server-side change; host files are only read when the flag is missing.
- **Login is server-rendered** — `/login` is HTML from `login.ts` (`AUTH_PAGE_TEMPLATE` + `{{ERROR}}`), not a React route. Successful POST → 303 + `Set-Cookie=omp-deck-session` + `cache-control: no-store`. Do **not** confuse `/login` (form → session cookie) with `/api/auth/oauth` (different surface).
- **Session reuse**: `globalSetup` logs in once and saves `storageState`; tests start pre-authenticated via `test.use({ storageState })` — avoids re-logging and keeps the 5-attempts/5min rate limiter out of the way.

**Flows (3-4 spec files, ~10-15 tests)**

| # | Flow | Notes |
|---|---|---|
| F1 | Unauth `/` → 303 → `/login` → form submit → 303 → `/` renders; wrong password → 401 "Incorrect password." | Highest value — exercises gate + login + redirect end-to-end |
| F2 | Gated API: `GET /api/tasks` no cookie → 401 JSON; with cookie → 200 `{tasks, states}` | Pure request fixture, no browser |
| F3 | `/tasks` renders: authed, header `N tasks · M columns`; create one task (UI or `POST /api/tasks`); title appears | Requires flag seed + default states in a fresh DB (seed via API if missing) |
| F4 | `/inbox` create: authed, sidebar create → set title + kind → click create → item card appears | Sidebar create path — same storageState as F3 |

**Not in scope (hard)**

- Chat/WS/sessions — `ws.ts` (WsHub) + agent backend (`InProcessAgentBridge`, `discoverAuthStorage()` reads the real `~/.omp/agent`) are unisolable without re-architecting. Full stop.
- Agent-registry-backed views: `/capabilities`, `/skills`, `/marketplace`, `/integrations`, `/kb` UI, `/memory` UI, `/roadmap` UI, `/settings`. Real watchers/`~/kb`.
- Onboarding wizard flow — composite is unisolable (real providers/kb/start-command files). Deferred; flag seed is the honest answer.
- Routine runs, run detail, WS push — live backend.
- Tasks DnD (drag-and-drop) — render + create assertion only.

**Runner**: Node ≥18 for the Playwright runner, chromium headless default — **not** Bun (`@playwright/test` is Node-targeted). The server child stays Bun (`bun apps/server/src/index.ts`, same entry as prod — with `OMP_DECK_WEB_DIST` set as above).

**CI**: `bun install --frozen-lockfile` + `bunx playwright install --with-deps chromium`; build step (`bun run build`) as a prerequisite before the Playwright job; **non-blocking at first** (mirror the docker / dev-compose `continue-on-error` pattern), flip to required after 2-3 green runs. Windows CI: shell-prefixed env in `webServer.command` doesn't work — use a launcher script or `cross-env`-style wrapper (not a blocker for Linux/macOS CI).

## Packaging + sign-off (unchanged from handoff)

- All work on `deck-server` jointly — committed (6 commits, PR #32 MERGED 2026-12-22, squash `4d07a8f`). Sign-off gates merge; merge + local main sync remain owner-directed (done: PR #32 merged by the owner).
- The deck-server working tree (event-trigger + restart-recovery + queue/notify fixes) is committed jointly on `deck-server` (group C, `0488ce1d69`), swept into PR #32 — it was NOT rebased around this work.
- E2E is a CI job, **not** a gate change — it lands as a new non-blocking job and does not alter the existing typecheck/test/build gates.

## Deliverable

`docs/plans/2026-12-20-paired-test-rollout.md` (this file). Both chunks shipped in group C (`0488ce1d69`): Layer A tests (~14 files), Layer B Playwright suite (3 specs + config + globalSetup), plus the non-blocking CI e2e job.
