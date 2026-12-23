# deck-server — operational runbook: keep the data, come back up the direct way

Companion to [deck-server-direct-install.md](./deck-server-direct-install.md) (the branch scope). This is the **operational** plan: how to get the deck running again via the direct install, keeping the existing data. **Status: executed 2026-12-19.** Phases 0–6 ran against the live host; Phase 7 (retire) stays open — the container files are kept as the optional rollback.

> **Do we have this plan today? Yes** — this file is the record of the plan that was executed. Phases are marked with the date they ran, not with unchecked boxes; nothing here was ticked off blindly.

## What's true today (2026-12-19, post-move)

- The prod container (`omp-deck-omp-deck-1`) is **stopped** (`Exited (139)`); nothing on 8788/5173 from docker; the deck is served by the **direct install** on `https://192.168.42.104:8788` (LAN bind, gate ON, owner-accepted posture).
- **Managed state now lives in `~/.omp-deck/`** (moved 2026-12-19, backup at `~/prod-data-backup-2026-12-19/`): `.env` (227 B — only `OMP_DECK_WORKSPACES`, with stale `/home/bun/...` paths), `deck.db` (221 KB) + `deck.db-shm` + `deck.db-wal`, `drafts/` (5 JSON files, 24 KB), `memory/` (`index.md` only, subdirs empty), `session-audit.log` (6.8 KB), `env-audit.log` (318 B), `onboarding.json`, `update-check.json`, `server.log` (current boot log).
- `./data/` is now **empty** (the files moved out; never deleted). The container files stay in place as the optional rollback.
- The repo's `apps/web/dist` is present (`index.html`), `node_modules` present, `apps/web/ssl/` has `server.pem` + `server-key.pem` (+ ca.pem/ca-key.pem/ca.srl — gitignored, never committed).
- Agent state (`~/.omp/agent`: `agent.db`, `sessions/`, `blobs/`, `skills/`, `agents/`, `commands/`, `models.yml`, `config.yml`, `plugins/`, `marketplaces.json`, plus `~/kb`) is **outside the repo, on the host, untouched by the container** — the direct path reads it natively. No migration needed for it.
- The repo's `.env` (gitignored, compose-only) carries the compose-level overrides, including the auth password and the LAN bind — **the direct path never reads this file** (by design). See the `.env`-leak note in the handoff doc: the spawned server process *does* load the repo-root `.env` in transit (Bun auto-loads it), which is what produces the LAN bind. Accepted as-is (owner decision, 2026-12-19) — not fixed in code.

## Data inventory — what moved where (executed)

| State | Location | Direct path | Migration | Status |
|---|---|---|---|---|
| deck-internal state (deck.db + wal/shm, drafts/, memory/, audit logs, onboarding.json, update-check.json, server.log) | `./data/` | `~/.omp-deck/` | **copy**, then verify | ✅ executed 2026-12-19 (backup at `~/prod-data-backup-2026-12-19/`) |
| managed `.env` (workspaces; no auth password) | `./data/.env` | `~/.omp-deck/.env` | **copy** (stale `/home/bun/...` paths still present — portability gap, owner call, NOT fixed) | ✅ copied 2026-12-19 |
| compose-level secrets (`OMP_DECK_AUTH_PASSWORD`, `OMP_DECK_HOST`, …) | repo `.env` | never read by direct path (in transit via Bun auto-load — accepted) | never carried manually | ⚠️ NOT carried — repo `.env` is compose-only; password stays compose-level (owner accepted the LAN bind) |
| agent state | host `~/.omp/agent`, `~/kb` | native | none | ✅ untouched |
| SSL certs | `apps/web/ssl/` | native read (server requires `server.pem` **and** `server-key.pem`; launcher checks `server.pem` alone) | none | ✅ present |
| web dist, node_modules | repo | native | none (verify freshness) | ✅ present |
| container image / volumes | (none — all bind mounts; no named volumes) | — | none | ✅ untouched |

## The plan (phases executed 2026-12-19)

### Phase 0 — Preconditions
- [x] Repo on branch `deck-server` (6 commits on top of `638c213` — conversion, bun pin, paired-test rollout + routines fixes, session-list P2, pre-existing hunks, CI web-build gate fix; PR #32 **MERGED** 2026-12-22, squash `4d07a8f`).
- [x] Gates pass on this tree — `bun run typecheck` PASS (4 workspaces); `bun test` PASS (526+ pass, 0 fail); `bun run build` PASS (bun 1.3.13 in this environment rejected the space-form `--cwd`; CI pins 1.3.14).
- [x] Nothing was running on 8788/5173 (verified).

### Phase 1 — Stop the container (idempotent)
The prod container had already exited (`Exited (139)`); nothing to stop. `docker ps` empty. All container-stack files stay in place (not deleted).

### Phase 2 — Back up before touching anything
```bash
cp -a ./data ~/prod-data-backup-2026-12-19/
```
✅ Done — backup verified (`~/prod-data-backup-2026-12-19/` holds the verbatim pre-move state; `server.log` is the stale container log, ignored). Kept in place; disposable once the owner is satisfied.

### Phase 3 — Migrate the managed state
✅ Done — `deck.db` (+ wal/shm), `drafts/` (5 JSON), `memory/` (`index.md`), `env-audit.log`, `session-audit.log`, `onboarding.json`, `update-check.json`, `server.log` all copied into `~/.omp-deck/`; `./data/` now empty; `~/.omp-deck/.env` copied as-is (stale `/home/bun/...` workspace paths NOT fixed — portability gap, owner call). The `.env` was intentionally **not** edited.

Note: the managed `.env` is still empty of secrets. The auth password lives only in the gitignored repo `.env` (compose-level). The direct path's bind is produced by the repo `.env` auto-load — accepted as-is (owner decision, 2026-12-19); see the handoff doc's `.env`-leak section.

### Phase 4 — Verify the web dist and node_modules
✅ Done — `apps/web/dist/index.html` present (working-tree build); `node_modules` present at repo root.

### Phase 5 — Start it, direct
```bash
setsid nohup node bin/omp-deck.mjs >> ~/.omp-deck/server.log 2>&1 </dev/null &
```
✅ Done — server running on `https://192.168.42.104:8788` (LAN bind, gate ON). Verified: `ss -tlnp` shows `LISTEN 192.168.42.104:8788` only (loopback refuses); `curl -fsSk https://192.168.42.104:8788/api/health` → 200 `{"ok":true,"version":"0.6.1"}`; `/` → 303 → `/login` (gate ON); `/api/tasks` → 401 (gate ON).

### Phase 6 — Verify it, honestly
✅ Done — health 200 (LAN only); `/` gates to `/login`; `/api/tasks` → 401; 32 tasks visible behind the gate; prod data (incl. `drafts/`/`memory/`) served from `~/.omp-deck/`. **Not done:** no browser-driven session list / KB render check — the gate requires the password for the UI; the data move + API responses are the verified evidence.

### Phase 7 — Retire nothing yet
- [ ] Leave the container stack files (`docker-compose.yml`, `.env`, `Dockerfile`, `./data/`, `~/prod-data-backup-2026-12-19/`) in place. The branch keeps the docker path as the explicit optional alternative.
- [ ] Decide, with the owner, when `./data/` and the backup become disposable. Until then they are the rollback.

## Known gotchas

- **The direct path runs the committed `deck-server` code** (6 commits, merged via PR #32, squash `4d07a8f`, 2026-12-22). The launcher/shim/docs/CI/guard changes in this branch are merged. The runbook does not bypass that.
- **The managed `.env` is intentionally empty of secrets.** The password currently lives in the compose-only repo `.env`; carrying it is a deliberate step, not a side effect — and it is not taken (owner accepted the LAN bind as-is).
- **The uploads root does not exist yet** (`~/.omp-deck/uploads/` absent). The server creates it on first write — verify after the first upload or after a restart.
- **Session traffic**: existing `~/.omp/agent/sessions/` (the host tree) is untouched and loads directly — the whole point of the direct path (same home as the CLI, one process tree).
- **The old container wrote `deck.db-wal` as 0 B and `deck.db-shm` as 32 KB.** They copy cleanly; SQLite rebuilds SHM if absent — do not delete them just because they look odd.
- **`onboarding.json` / `update-check.json`** are ephemeral UI/update state — harmless either way (the UI re-derives).
- **`env-audit.log` / `session-audit.log`** copy along so the post-cutover audit trail stays contiguous with what the container wrote.
- **`apps/web/ssl/` is gitignored** — the launcher's URL fallback reads it from the working tree; the certs are a host-local, never-committed artifact. Do not commit, bake, or upload them.
- **Do not delete or move `~/kb`, `~/.omp`, or any other host path** as part of this — the direct path reads them as the CLI does; they are not the deck's managed state.
