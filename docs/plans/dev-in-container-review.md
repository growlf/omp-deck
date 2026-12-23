# Review — dev-in-container (PR #4, worktree feat/dev-in-container @ 1fd7859) · MERGED 2026-11-28 (squash)
> **SUPERSEDED (2026-11-29)** — the whole-repo-mount + named-shadow-volume shape verified here is dead. Current shape: prod loopback `127.0.0.1:8788` (server) + `127.0.0.1:5173` (Vite) with host-side `kb`/`data`/`agent` binds; dev loopback `127.0.0.1:8789` (server) + `127.0.0.1:5174` (Vite) with `.deck-dev` seeded copies (kb/data/agent), surgical mounts (manifests + node_modules + packages/ + apps/ — no repo root, no .git, no root .env), shared ./workspace, no shadow volumes. Loopback-only; plain HTTP by default (HTTPS when dev certs exist under apps/web/ssl/). Dated content below is history, not the current design.

Reviewed 2026-11-28 by four independent subagents, each loaded with the review skill
(`/home/netyeti/.omp/agent/skills/review/SKILL.md`):

| Agent | Role | Verdict |
|---|---|---|
| ReviewSecurity | `security-reviewer` | ⚠️ should-fix, 0 blocking |
| ReviewVerify | `task` (live stack bring-up + tests) | ✅ PASS (all 9 steps) |
| ReviewAudit | `task` (diff/plan audit) | ⚠️ should-fix, 0 blocking |
| ReviewDocs | `task` (docs/process audit) | ⚠️ should-fix, 0 blocking |

Every finding cites file:line. All claims are backed by commands run or files read
in the worktree `/home/netyeti/Projects/omp-deck-worktrees/feat-dev-in-container`
(branch `feat/dev-in-container`, commit `1fd7859` (+ fix commit `682f97a`) on `origin/main` `946fb0a`,
4 files + fix commit touching 6 files (+120 then +71 −8)). Prod untouched throughout: `omp-deck-omp-deck-1`
healthy on `127.0.0.1:8788`, images and shared prod named volume never rebuilt.

**Headline: the 4-file diff is correct and fully verified end-to-end. No blocking
findings. **All S1–S4 (+ S5/S6/S7/S8) fixes are now landed in fix commit `682f97a`**
(stale-dist comment, restart `"no"`, .env/ssl/workspace exclusions, CONTRIBUTING section,
CHANGELOG entry, plan status/count, ROADMAP Next Up, PR body corrections — see below).
Verdict updated: merge-ready for human sign-off (**merged 2026-11-28**).**

---

## Live verification (ReviewVerify) — ✅ all 9 steps PASS

All 9 steps PASS with quoted evidence:

- `docker compose config`: project `omp-deck-dev`, image `omp-deck-dev:latest`,
  ports ONLY `127.0.0.1:8789->8789` + `127.0.0.1:5174->5174` (prod 8788/5173 untouched),
  `OMP_DECK_WEB_DIST:""`, all 3 provider keys `""`, volumes `.:/app` +
  `./.deck-dev:/data/omp-deck` + `./.deck-dev/agent:/data/omp-agent` + `./workspace:/workspace`
  (**no prod named volume**), no healthcheck (`!reset`), `command:["bun","run","dev"]`,
  `NODE_ENV:"development"`, `stop_signal: SIGTERM`, 10s grace, `restart: unless-stopped`,
  network `omp-deck-dev_default` isolated.
- `docker compose build` (cache, 1.52s) + `up -d` → container healthy, both ports.
- `curl -fsS http://127.0.0.1:8789/api/health` →
  `{"ok":true,"pid":10,"defaultCwd":"/workspace","version":"0.6.1","uptimeSecs":15}`.
- `curl -fsS http://127.0.0.1:5174` → HTTP **200** (plain HTTP; no ssl).
- HMR: `touch apps/web/src/App.tsx` → logs `[vite] hmr update /src/App.tsx, /src/styles.css`.
  Content-edit of `apps/server/src/config.ts` → server full-restart block (real, but ~10–20s
  latency — a 6s grep is too short). Both reverts clean.
- Persistence across `down`/`up`: `.deck-dev/deck.dev.db` **sha256 identical**
  (`40cf07c5…`) + `-wal`/`-shm`/`update-check.json`/`agent/` survive; post-restart health ok.
- `gitleaks git --log-opts="origin/main..HEAD"` → 1 commit scanned, **no leaks found**;
  per-file `gitleaks dir` on the 4 changed files — **all clean**. (Whole-tree `dir` scan
  reports 3 findings, all pre-existing/untracked: jwt dummy test fixture
  `apps/server/src/credential-quality.test.ts:89` on origin/main; ssl
  `server-key.pem`/`ca-key.pem`, gitignored, never committed.)
- `bun test` → 328 pass, 0 fail, 882 expects, 36 files, ~12s; `bun run typecheck` → all 4 workspaces exit 0.
- Tear-down clean: dev project leaves no containers; `docker ps` shows prod `omp-deck-omp-deck-1` healthy.
- Prod: `omp-deck-omp-deck-1 Up 11h (healthy)`, `127.0.0.1:8788->8787/tcp`, health ok:true (0.6.1, uptime 41044s).
- Diff exactly 4 files (`.dockerignore`, `.gitignore`, `Dockerfile.dev`, `docker-compose.dev.yml`),
  +120 / 0 deletions, exactly 1 commit; main checkout and git stacked untouched.

## Should-fix

### S1 — Stale-dist "fix" is probabilistic, not guaranteed
`docker-compose.dev.yml:28-30` sets `OMP_DECK_WEB_DIST:""` with comment
"never serve the prod bundle". `apps/server/src/config.ts:44-58` (`resolveWebDist`):
empty explicit value is **dropped** by `.filter((c): c is string => Boolean(c))`, then the
fallback chain `cwd/public` → `../web/dist` → `../../apps/web/dist` runs. If any `dist/`
ever exists in the bind-mounted checkout (e.g. after a `vite build`), the dev server serves
it despite the env var. Nothing in the current worktree breaks today (no dist dirs verified),
and the plan documents the no-dist assumption — but the comment overstates the mechanism.
Fix: document in the comment that stale-dist is only excluded because no dist exists, or gate
static serving on `NODE_ENV` explicitly. (Plan decision 12 acknowledges the same assumption.)

### S2 — `.dockerignore` does not exclude `.env`
`.dockerignore:1-28` excludes git/node_modules/dist/log/data/workspace/.reconcile/.omp/screenshots,
but no `.env` or `.env.*` exclusion. The build never bakes `.env` (Dockerfile.dev copies
manifests only), so this is hygiene, not a leak — but any real `.env` with provider keys would
still be sent to the daemon. Fix: add `.env` and `**/.env`.

### S3 — `.gitignore` does not cover `./workspace`
The shared prod workspace dir is untracked and un-ignored (`git check-ignore workspace`
→ no match, worktree and main checkout). It's empty today; the first prod-write file
shows up as `?? workspace/`. `.dockerignore` excludes it; `.gitignore` doesn't — asymmetric.
Fix: add `/workspace/` (or `workspace/`) to `.gitignore`.

### S4 — `restart: unless-stopped` + PR body claim — no agreement
`docker-compose.dev.yml:23` ships `restart: unless-stopped` → the dev stack auto-starts
on daemon boot, on port 8789. The PR body caveat says "Not started automatically on boot — this
is a dev path". The plan (decision 13) says `restart: unless-stopped` kept "only if desired".
The implementation and the PR body disagree. Fix: either drop `restart:` for the dev stack,
or fix the PR body to state it auto-starts. Do not keep both.

### S5 — Plan decision 14 (CONTRIBUTING.md section + kill-switch) not shipped
`docs/plans/dev-in-container.md:57` + critiques P1 #17: "add a CONTRIBUTING.md section
(container dev loop + worktree fallback…) … Add a kill-switch line: production compose,
`omp-deck-omp-deck-1`, and host `127.0.0.1:8788` stay untouched."
Shipped PR diff: only 4 files — no CONTRIBUTING.md, no kill-switch line anywhere.
ROADMAP's "Followed by" line honestly lists these as pending, but the plan presents
decision 14 as in-scope and the PR body says "Implements docs/plans/dev-in-container.md"
(overclaim). Fresh-clone readers see only the old worktree pattern.
Fix: land a short CONTRIBUTING.md "Container dev loop" section + kill-switch line, or
explicitly scope them out in the PR body.

### S6 — Fresh-machine/team path undocumented
Plan:38-40 commits to host-node_modules reuse (Linux-only, x64, uid 1000, bun ≥1.3.14)
as the only implemented scheme; the fallback (anonymous volume + in-container
`bun install --frozen-lockfile`) exists only in the untracked plan/critiques, never in shipped docs.
Fresh machine without `node_modules`: `.:/app` mount shadows nothing, `bun run dev` boots
against an empty `/app` — no in-repo doc path exists. PR body carries the precondition once
but none of the fallback.
Fix: ship a CONTRIBUTING.md/README paragraph covering the fresh-machine fallback or link
the plan, and stop repeating "the fallback is documented" as done.

### S7 — Stale prod-stack docs unmarked
`docs/plans/dev-in-container.md:89` lists "Marking PLAN.md / OMP_DECK_DOCKER_COMPOSE_PLAN.md as
executed" as out-of-scope — but neither the PR body nor ROADMAP.md acknowledges it, and both
files still read "nothing changed yet / proposed" (`PLAN.md:3`, `OMP_DECK_DOCKER_COMPOSE_PLAN.md:3`).
Fix: acknowledge the follow-up in the PR body/roadmap, or mark both executed.

### S8 — PR body mischaracterizes `OMP_AGENT_DIR` as an env override
The dev compose sets only `OMP_DECK_WEB_DIST`/`OMP_DECK_DATA_DIR`/`OMP_DECK_DB_PATH`/
`OMP_DECK_WEB_PORT`/`NODE_ENV`/keys — **no `OMP_AGENT_DIR`**; it is inherited from the base file
(`/data/omp-agent`). Net effect identical (dev agent volume binds the same target), but the PR
body lists `OMP_AGENT_DIR:/data/omp-agent` as an "env override". Fix: move it to the
"inherited" list or remove it.

## Nit

- **N1 — `.dockerignore:1-2` comment overclaims**: "No sources, no data, no secrets" —
  sources (`apps/server/src`, `apps/web/src`, `packages/protocol/src`) ship in the context
  (never baked). Reword to "no baked sources/node_modules".
- **N2 — `.dockerignore::**/ssl/*.pem` + `*.srl` is extension-narrow**: other ssl variants
  (`*.der`, `*.p12`, `*.key`) would ship. Exclude the whole `**/ssl/` tree instead.
- **N3 — `.gitignore` misses `./.omp/`**: the .omp scratch dir ships in the mount? Excluded
  from `.dockerignore`; un-ignored in `.gitignore`.
- **N4 — PR body "no `OMP_DECK_WEB_DIST`"**: merged config actually emits `OMP_DECK_WEB_DIST:""`
  (present but empty). Not false, imprecise.
- **N5 — plan status/self-staleness**: `docs/plans/dev-in-container.md:3` says
  "Status: proposed … nothing changed in the working tree"; 4 files shipped. Plan:93 says
  "12 P0/P1 fixes" but critiques log lists 10 P0 + 7 P1 = 17 rows. `Dockerfile.dev:35`
  comment "8787 = server" and `EXPOSE 8787` are stale (dev server port is 8788).
  Plan decision 6 says dev maps `127.0.0.1:8789:8789` — the new shape maps `8789` to `8789`.
- **N6 — `CHANGELOG.md` [Unreleased] empty** (`CHANGELOG.md:5-6`); repo ships per-milestone
  entries (0.6.1, #10). No entry owed/acknowledged either way.
- **N7 — plan + critiques untracked** (`docs/plans/` untracked; fresh clone cannot read links).
  Accurate disclosure, but PR body/ROADMAP link paths that don't exist in a fresh clone.
- **N8 — ROADMAP "Next Up" section stale**: item 1.1 row says DONE; the Next Up paragraph still
  frames 1.1 as the very next thing and names `/roadmap work 1.1`. Point at follow-up.
- **N9 — `.dockerignore` `*.log` vs `.logs/`**: `.logs` is covered by both; fine.

## Verified OK (evidence quoted by the reviewers)

- **Branch hygiene**: exactly 1 commit (`1fd7859`) on origin/main..HEAD; exactly 4 files;
  120 insertions; no prod files; no apps/desktop (`no package.json` anywhere); no app code;
  nothing from the user's main checkout staged or committed.
- **Merged config** (`docker compose config`): project `omp-deck-dev` ✓; image `omp-deck-dev:latest` ✓;
  ports ONLY 8789+5174 ✓; env keys/provider keys empty ✓; volumes as planned, no prod volume ✓;
  `restart: unless-stopped`, SIGTERM/10s grace ✓; no healthcheck (`!reset`) ✓; network
  `omp-deck-dev_default` isolated ✓.
- **Image**: `oven/bun:1.3.14`; in-image `bun --version` → 1.3.14; `USER 1000:1000`; `WORKDIR /app`;
  `EXPOSE 5173 8787` (8787 stale comment, see N5); ~86MB; manifests only (package.json, bun.lock,
  tsconfig.base.json, 3 workspace manifests + protocol) — no sources/node_modules baked ✓.
- **Gitleaks**: 1 commit on the diff scanned, 0 leaks; 4 changed files clean. Worktree findings = 3
  pre-existing/untracked (jwt dummy fixture on origin/main; ssl server/ca keys, gitignored).
- **Artifact**: `bun test` → 328 pass, 0 fail, 882 expects, 11.87s; `bun run typecheck` → 4 packages, exit 0.
- **Engines floor**: root package.json `engines: {bun: >=1.3.14, node: >=18}`; image bun 1.3.14 ✓;
  host bun 1.3.13 < floor — caveat documented in PR body ✓.
- **`.gitignore`**: `.deck-dev/` (covers deck.dev.db, -wal, -shm, agent/, update-check.json,
  managed `.env`) ✓; `apps/web/ssl/` (ca-key.pem and server-key.pem mode 600 ✓; public pem/srl mode 664 ✓) ✓;
  `.env` / `.env.*` / `!.env.example` (pre-existing) ✓; `.logs` + `*.log` + `.deck-data` (pre-existing) ✓.
- **`.dockerignore`** matches the plan's list: `.git`, `**/node_modules`, `**/dist`, `**/.vite`,
  `**/*.log`, `**/.deck-dev`, `**/.deck-data`, `**/ssl/*.pem`, `**/ssl/*.srl`,
  `apps/server/data`, `**/data`, `**/workspace`, `workspace`, `.logs`, `.reconcile`, `.omp`,
  `screenshots` ✓ — keeps prod data + ssl keys out ✓.
- **`.deck-dev/` perms**: dir and `agent/` are mode 700 ✓ (plan's chmod-700 decision).
- **Web**: plain HTTP serving — no ssl dir; `vite.config.ts` serves plain HTTP (no CA, no auto-detect); `NODE_ENV=development` → server `devMode: true` ✓.
- **Supervisor**: root `dev` script = `bun run --filter '@omp-deck/server' --filter '@omp-deck/web' dev`
  (exactly the plan's recommended form — `command: ["bun","run","dev"]` is equivalent);
  `apps/server/package.json` dev = `bun --hot src/index.ts` ✓; `apps/web/package.json` dev = `vite` ✓.
- **Workspace-shared tradeoff**: documented in compose comment (`:45-46`) and PR body caveat ✓ —
  not silently made.
- **No out-of-scope changes**: prod `Dockerfile`/`docker-compose.yml` untouched ✓; apps/desktop not deleted ✓;
  `docker compose watch` deferred ✓.

## Worktree hygiene — resolving the stale probe finding

ReviewSecurity and ReviewDocs reported an uncommitted `// hmr-probe-2` comment at the end of
`apps/server/src/config.ts`. **This is stale**: ReviewVerify (concurrent agent, same worktree)
appended `// hmr-probe` and reverted via `git checkout -- apps/server/src/config.ts`. Final state
verified directly: `git status --short` → empty; `git diff` → empty; `config.ts` tail shows the
proper closing `}`; branch commit `1fd7859` does not contain the probe. **No dirt remains**;
the probe finding is not actionable. Lesson: verification agents sharing a worktree can race
against each other's probes — the final tree is unaffected.

## Verdict

**⚠️ COMMENT *(historical — superseded)*.** As of 2026-11-28, all should-fix items — S1 (stale-dist
comment), S2 (`.env` exclusion), S3 (`workspace/` + `.omp/` gitignore), S4 (`restart: "no"` + PR-body
correction), S5 (CONTRIBUTING.md Container dev loop section + kill-switch), S6 (fresh-machine fallback
path in CONTRIBUTING) — are landed in fix commit `682f97a` on `feat/dev-in-container`, together with
N5 (Dockerfile.dev comment + EXPOSE 8788/5173), N1/N2 (.dockerignore header/.ssl/.env/header),
CHANGELOG `[Unreleased]` entry, plan status/count staleness fixes, ROADMAP Next Up update, and the
stale prod-stack plan files (`PLAN.md`, `OMP_DECK_DOCKER_COMPOSE_PLAN.md`) deletion. The PR body was
corrected via REST API. **Merge decision remains human-only; nothing has been pushed by this phase.**

## Disclaimer

The user's uncommitted main checkout (`feat/merge-marceloj-fixes`) was never read, edited,
reverted or staged. Production stack on port 8788 and billion-context on 8787 were never touched.
Dev stack is down; worktree and branch `feat/dev-in-container` are kept in place, no merge/push/PR
was performed beyond what was already done (PR #4 MERGED 2026-11-28, squash).
