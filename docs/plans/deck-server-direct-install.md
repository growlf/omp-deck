# deck-server — direct-install default + branch-only guard (handoff)

Branch: `deck-server` (committed + PR'd, not merged) · Basis: `main` @ `638c213` (fix(web): dev-cockpit gate parity — proxy /login + /uploads, redirect 401 → /login (#26)) · PR #32 OPEN (https://github.com/growlf/omp-deck/pull/32) — 6 commits, 58 files, +5465/−590 · not merged, not pushed

**Status: committed on `deck-server` (6 commits, HEAD `4f7745f91c`), PR #32 OPEN (not merged).** Whole-tree commit was owner-authorized (m04332); the CI web-build gate fix shipped in the 6th commit (`4f7745f91c`). Post-move verification 2026-12-19 (below): the direct install is running; the move is executed; the `.env` leak is accepted as-is.

## Why this branch exists

The container stack (`docker compose up -d`) has been the deck's "official" way to run. The working tree on this branch flips the default to a **direct install** — the deck runs as a Bun process on the host, with Docker kept as an explicit, optional path — and aligns the project's mechanical branch guard with the documented branch-only policy. Both pieces were in flight at session start (2026-12-19); this doc is the only record of them. This branch is the only place they exist.

## The planned conversion back

This branch is the planned conversion **back** to a non-Docker-based install by default. It reverses the direction the repo has been heading in since Nov 2026 — it does not extend it. The stated intent (owner, 2026-12-19): the deck is supposed to default to a plain host install again, with the container path kept as an explicit, optional alternative — never deleted, never re-promoted to default.

What actually happened, in order:

- **2026-05-20 — initial public release (`041fb70`)** — direct install, no Docker: `bun install`, `bunx omp-deck`, bun-process runtime.
- **2026-05-29 — v0.6.0 / v0.6.1** — "Global install (recommended)" in the README: `npm install -g omp-deck`, the deck bundles the agent SDK in-process, boots on `127.0.0.1:8788`. The deck was a host-side product.
- **Nov 2026 — dev-in-container (PR #7; commits `1fd7859`, `682f97a`, `f2b65f8`, `e268205`, `8d62baf`, `6c9c818`)** — the dev stack moved to Docker (`Dockerfile.dev` + `docker-compose.dev.yml`, Vite-served web, `bun --hot`, loopback 8789/5174). Docker became the default for day-to-day dev.
- **PR #21 / `30ff995` + `cf11c21`** — unified launcher, prod loopback default, RW owner-home mount — Docker became the default for prod too (`docker compose up -d --build`).
- **This branch** — reverses it. Direct install is the default again; Docker stays, explicit and optional.

What the reversion commits to:

- The default path (`bash Start-OMP-Deck.sh` with no args, `bin/omp-deck.mjs`) is the direct install. Docker is never the default and is never silently promoted.
- The container path stays in the tree and stays documented as "(optional)" — `start dev` / `start prod` still work. Nothing is deleted, nothing is half-moved.
- Docs assert direct install as the recommended and only documented default path (README, docs/install, docs/configuration, docs/deployment, docs/upgrading) — consistent with the direct-install-as-default posture, not a new "global install" claim. (The package is unpublished; the docs say so.)
- CI keeps the docker jobs as `continue-on-error` regression signals; the direct-install matrix is what gates merges.
- The direct-install runtime is one process tree on the owner's host — state in `~/.omp-deck` (or `OMP_DECK_DATA_DIR`), agent data in `~/.omp/agent` and `~/kb`, same as the `omp` CLI. The container path exists for those who want isolation; it is not the recommended path.
- The guard rewrite is mechanical-policy alignment, not part of the conversion itself — it matches the already-documented branch-only rule.

**Note:** nothing in the new or changed files on this branch states the intent above — the docs record the new posture (direct install is recommended, docker optional) but none of them say *why* the deck is moving back. This section is the record. If this branch ships, the alongside change worth considering is adding the same short history to the README (or a docs/plans/ entry) so the posture is self-explanatory to new readers.


## Piece 1 — Direct install becomes the default path

Default invocation is now `bash Start-OMP-Deck.sh` (no args) → detached direct start. Docker paths remain, explicit.

**`Start-OMP-Deck.sh` rewritten (~351 lines changed).** Args:
- `start [direct|dev|prod]` (default `direct`) — `direct`: setsid-detached `node bin/omp-deck.mjs`, log + pidfile in the data dir (`~/.omp-deck` or `OMP_DECK_DATA_DIR`); preflight (bun on PATH, server entry, node_modules, web dist, data dir, URL), health-check loop (30 × 0.5s) with a pid-alive guard on success (a healthy check alone proves nothing — another server can answer on the same port), `open <url>`. `dev`/`prod`: docker paths, unchanged in shape.
- `foreground` — direct install, foreground (`exec node bin/omp-deck.mjs`, Ctrl+C to stop). Previously meant dev stack.
- `stop [direct|dev|prod]` (default `direct`) — `direct`: kill pidfile pid, 20 × 0.5s grace, warn if still alive (pidfile removed). `dev`/`prod`: `docker compose down`.
- `status` / `logs` (default `direct`) — pid + URL + data dir / tail the server log; `dev`/`prod`: `docker ps` / `docker logs`.
- `check` — preflight for **direct + prod + dev**, exits 1 on any failure. The direct preflight runs with a `check` mode argument that never creates the data dir (it reports it as absent) — `check` is read-only.
- `direct_url()` mirrors the server's own HTTPS fallback exactly: `https` when `apps/web/ssl/server.pem` AND `server-key.pem` both exist and `OMP_DECK_DEV` is not `1` — else `http`; binds `OMP_DECK_HOST` (default 127.0.0.1) : `OMP_DECK_PORT` (default 8788). Both launcher and server derive the scheme from the same two pems and the same `OMP_DECK_DEV === "1"` rule (`launcher-lib.sh`, sourced by the launcher; `apps/server/src/index.ts` line 152-159).

**`bin/omp-deck.mjs`** — now exports `OMP_DECK_DATA_DIR` (default `~/.omp-deck`) so env-store agrees on the managed .env location; still exports `OMP_DECK_DB_PATH` (default `<dataDir>/deck.db`), `OMP_DECK_UPLOADS_ROOT`, `OMP_DECK_WEB_DIST`, `OMP_DECK_DEFAULT_CWD`.

**`apps/server/src/env-store.ts`** — blank shell values (unset or empty/whitespace) now count as unset in both `loadManagedEnvIntoProcess` and `applyManagedEnvUpdatesToProcess` (compose and host shells both export empty strings for unset vars; an empty credential is not a valid value). Consequence: the managed `.env` (Settings → Env) can fill any key the launching shell never supplied a real value for.

**`.github/workflows/ci.yml`** — `docker build + boot smoke` and `dev compose config + image build` jobs gain `continue-on-error: true` and are renamed "(non-blocking)" — the direct-install matrix (bun 1.3.14, ubuntu/macos/windows) is what gates merges; the docker jobs stay as non-blocking regression signals.

**`.env.example`** — rewritten: direct-install vars first (OMP_DECK_HOST/PORT/DATA_DIR/DB_PATH/WEB_DIST/DEFAULT_CWD/AUTH_PASSWORD/LOG_LEVEL/provider keys/runtime overrides), then the compose-level vars marked "OPTIONAL — container path only" (OMP_DECK_HOST_HOME/SSL_DIR_HOST/DATA/host-level mounts + the 13 dev read-only mirror vars `OMP_DECK_{KB,SKILLS,AGENTS,COMMANDS,MODELS_YML,CONFIG_YML,EXTENSION,PLUGINS,MARKETPLACES,PROJECTS_BASE_DIR,DOCS,DOWNLOADS,PICTURES}_HOST` + dev-owned state dirs).

**Docs rewritten around direct-install-first** (`README.md`, `docs/configuration.md`, `docs/deployment.md`, `docs/install.md`, `docs/upgrading.md`):
- No separate Vite process — the server serves the built `apps/web/dist`; single port 8788 (`OMP_DECK_HOST`/`OMP_DECK_PORT`); direct install is the recommended and only documented path.
- Self-signed TLS from `apps/web/ssl/server.pem` + `server-key.pem` when present and not dev — both launcher and server apply the identical rule: both pems exist AND `OMP_DECK_DEV` is not `1` (`apps/server/src/index.ts` lines 150-159; `launcher-lib.sh`). HTTPS fallback URL matching the server exactly.
- State in `~/.omp-deck` (or `OMP_DECK_DATA_DIR`): deck.db, uploads/, managed .env, server log + pidfile; the agent data stays in `~/.omp/agent` and `~/kb` — one process tree, one set of sessions.
- `npm install -g omp-deck` is not available (package unpublished, 404s) — from-source path only.
- Dev: `bun run dev` in a git worktree (server `bun --hot` + Vite on 5173, shared `~/.omp/agent` + `~/kb`, nothing isolated).
- Docker path kept as an explicit optional alternative; dev-compose URL stays `http://127.0.0.1:5174` (docker), prod stays host networking on 5173 (docker). The auth gate docs (login page, 5-in-5min → 5-min lockout, `omp-deck-session` cookie, session-audit.log at `<dir of OMP_DECK_DB_PATH>/session-audit.log`, JSONL, mode 0600, 10 MiB retention) are unchanged.

**`Start-OMP-Deck.cmd`** — comment retitled: direct install is the default; this `.cmd` is an optional docker-only dev tool (the dev service still runs only in the docker stack; there is no host-side dev mode in it).

## Piece 2 — Branch-only worktree guard

**`.omp/hooks/pre/worktree-guard.js` (~345 lines changed)** — the strict main-checkout read-only allowlist is replaced with a **branch-only gate**. Mechanical enforcement now matches the documented project policy ("Editing happens only on a branch other than main"):
- File-mutation tools (`edit`/`write`/`ast_edit`): target's containing checkout must be on a branch other than `main` — worktrees (`.wt/*`) are **not** required; outside any repo → allowed.
- Shell-like tools (`bash`/`sh`/`shell`/`exec`/`eval`): file-writing redirects (`>`/`>>`) on `main` are blocked; everything else allowed.
- Remote/shared-state ops stay owner-gated on **any** branch: `git push` and `gh pr merge` (owner prompt, fail closed); `gh pr create` allowed with a note.
- Unknown branch / unknown CWD / unparseable tool shape → allow (never crashes; deterministic main-branch edits fail closed, never an owner prompt).
- Repo resolution helpers `repoRootAt`/`branchAt` via `git rev-parse`/`git branch --show-current`; CWD resolved through `cd`/`pushd`/`popd` segments and `git -C` overrides.

Note: this file is tracked (`!.omp/hooks/pre/worktree-guard.js` in `.gitignore`) — it ships in a PR, shared project policy.

## What this branch does NOT touch

- No changes to `main`, `origin/main`, or any other branch; no pushes, no PRs, no merges.
- No code changes outside `apps/server/src/env-store.ts` — the only runtime-code change is the blank-shell-value semantics in `env-store.ts`.
- No changes to `.github/workflows/ci.yml` beyond the two docker jobs' `continue-on-error` + name (direct-install matrix gates unchanged).
- Unrelated workstreams (not part of this branch): the `feat/session-start-deck-restart` worktree (`.wt/session-start-deck-restart`, commit `ac5fdcc` — dev-stack restart hook at session start, never touches prod); the `.omp/hooks/pre/session-start-check.js` and `.omp/hooks/post/session-note.js` machine-local hooks (untracked, gitignored).

## Path to resolution (not yet done)

1. **Review** the 12-file diff (`git diff`) — confirm scope is exactly the two pieces above, nothing else.
2. **Rebase onto `origin/main`** (`e73013b`). Known conflict: #31 ("print the actual prod URL on start") touched 3 lines of `Start-OMP-Deck.sh` — the rewritten prod block lost that fix (`echo "Deck up (docker prod). Web on port 5173 (self-signed HTTPS)."` + no `open`). Resolve by keeping #31's fix in the new prod block: `https://<OMP_DECK_HOST or 127.0.0.1>:5173/` + `open`.
3. **Verify** (ran on this working tree, 2026-12-19): `bun run typecheck` — PASS (4 workspaces); `bun test` — PASS (526+ pass, 0 fail); `bun run build` — PASS (at the time: bun 1.3.13 in this environment rejected the space-form `--cwd`; CI pins 1.3.14). Re-run after any further edit.
4. **Commit + push + PR** — owner authorization required for push/merge. `gh pr create --repo growlf/omp-deck --base main`. Never auto-merge; squash-merge only.
5. **Post-merge** — clean up the branch/worktree per the usual workflow.

## 2026-12-19 — live verification, data move, and the `.env` leak (accepted as-is)

Live verification and the production-data move ran on 2026-12-19 against the working tree (now committed on `deck-server`, PR #32 open):

- **Production data moved.** Backup copied verbatim to `~/prod-data-backup-2026-12-19/` (outside the repo, outside the data dir). `./data/` was then moved into `~/.omp-deck/`: `deck.db` (+ wal/shm), `drafts/` (5 JSON, 24 KB), `memory/` (`index.md` only), `env-audit.log`, `session-audit.log`, `onboarding.json`, `update-check.json`, `server.log`. `./data/` is now empty. The managed `.env` in `~/.omp-deck/.env` still holds only `OMP_DECK_WORKSPACES` (stale `/home/bun/...` paths — portability gap, owner call). Backup left in place; disposable once the owner is satisfied.
- **Direct install running.** Restarted via `setsid nohup node bin/omp-deck.mjs >> ~/.omp-deck/server.log 2>&1 </dev/null &`. Verified: `ss -tlnp` shows `LISTEN 192.168.42.104:8788` only (loopback refuses); `https://192.168.42.104:8788/api/health` → 200 `{"ok":true,"version":"0.6.1"}`; `/` → 303 → `/login` (gate ON); `/api/tasks` → 401 (gate ON). 32 tasks behind the gate. The owner accepted the LAN-bound posture as-is (2026-12-19).
- **`.env` leak — accepted as-is.** Repo-root `.env` (gitignored, compose-only — carries `OMP_DECK_HOST=192.168.42.104` + `OMP_DECK_AUTH_PASSWORD`) is auto-loaded by Bun into the spawned process. The shim fix (`bin/omp-deck.mjs` lines 89–93: `spawn("bun", ["--no-env-file", SERVER_ENTRY, ...args])`) is **not effectual** — the repo `.env` still loads inside the server's `InternalUrlRouter` import (a bare `bun` with no env-file load yet + the import + any use → LAN host + password in env). The boot log shows LAN host + `devMode:true` despite no HOST/AUTH/DEV in the process environ. Per the owner's decision (m00249), this is **not** being fixed in code this session — it is documented here so the LAN bind + gate-on state is honest rather than claimed-safe. Loopback exposure without the gate is the actual failure mode to avoid (do not bind beyond loopback without the password carried into the managed `.env`).
- **Working tree clean:** 6 commits on `deck-server` (HEAD `4f7745f91c`), working tree clean. PR #32 OPEN (not merged, not pushed).

## Known caveats

- **Gates run on this tree** (2026-12-19) — `bun run typecheck` PASS (4 workspaces); `bun test` PASS (526 pass, 0 fail, 1358 expect, 56 files); `bun run build` PASS (bun 1.3.13 in this environment rejected the space-form `--cwd`; CI pins 1.3.14). Re-run after any further edit.
- **Doc/code consistency** — the guard rewrite deliberately diverges from the older `.omp/hooks/pre/worktree-guard.js` shape (strict allowlist); the project AGENTS.md text already describes branch-only policy, so this should land consistently — do not re-add worktree requirements.
- **Hook enforcement applies to sessions started after the change** — the file loads at session start, so edits only take effect in a new session (`.omp/hooks/pre/worktree-guard.js`). The hook itself reads the branch state from the containing checkout on every invocation (`branchAt()`, memoized per-handler), so there is no branch-state staleness beyond that.
- **Branch state** — `deck-server` has 6 commits beyond local `main` (f4160b2f30 conversion · 88d904054e bun pin · 0488ce1d69 paired-test rollout + routines event/recovery/cap/queue fix · cbaacd2d91 session-list P2 · 026616f6e2 pre-existing ci/.gitignore hunks · 4f7745f91c CI web-build gate fix). Origin/main is 1 ahead (`e73013b`). PR #32 OPEN. If this work is abandoned, the alternative is to close the PR and discard the branch (owner decision).
- **Misleading CI naming risk** — the docker jobs now say "(non-blocking)"; keep the matrix required in the branch-protection rule so they don't accidentally become required too.
