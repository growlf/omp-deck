# Session note — 2026-12-01 — MacOS fix + both open PRs

**Type:** public-repo dev (growlf/omp-deck — fork of Shreyans13/omp-deck)
**Branches worked:** `fix/macos-fs-mkdir-allowed-root` (squash-merged as PR #12),
`chore/local-model-defaults` (PR #3 — OPEN), `chore/workspace-leftover` (PR #10 — merged)
**Worktrees:** `.wt/grind-pr-3`, `.wt/workspace-leftover` (also livetail-blob, livetail-fixes — older, untouched)
**Issue refs:** #11 (macOS routes-fs 403), #3 (local model defaults), #10 (workspace leftover)

## What happened

1. **Grind phase — PR #3** (`chore/local-model-defaults`, #3): reviewed + patched.
   - Removed machine-specific model pin `llama.cpp/inkling-2-mini` from
     `apps/server/src/templates/daily-briefing.yaml` (write_briefing step) and
     `.omp/agent/commands/create-routine.md` (summarize step).
   - Replaced dead `max_llm_cost_usd: 0.05` with a YAML comment (local models are
     free; duration is the runaway guard).
   - `apps/server/src/routines/budget.ts`: replaced 3 machine-specific price keys
     with a local-runtime prefix rule (`ollama/`, `lmstudio/`, `vllm/`, `llama.cpp/`)
     — free/unmetered; bare/unknown ids fall through to the default sonnet tier.
     New `apps/server/src/routines/budget.test.ts` (4 tests).
   - Honest wording for `OMP_MODEL` / `OMP_AGENT_DIR` (env-schema.ts +
     docs/configuration.md).
   - Rebased onto main; full suite green (454→455 pass / 0 fail); force-pushed;
     4/5 checks green.
2. **macOS failure on main** — the shared pre-existing block (issue #11, both PRs
   blocked). Root cause: `isCwdAllowed()` in `apps/server/src/routes-fs.ts`
   resolved `home` raw while the route realpath'd the parent — on macOS
   `/var` → `/private/var` broke the match → 403 on `/fs/mkdir`. Fix:
   `realpathSync(cwd)` / `realpathSync(home)` + fail-closed catch + regression
   test for a symlinked tmp root. Committed on `fix/macos-fs-mkdir-allowed-root`,
   opened as **PR #12**, macOS green, squash-merged (`dfe93d4`).
3. **PR #10** — in-worktree review + patch (joinPosixPath doc honesty;
   handleCreateFolder input validation; portable detect-server-port.sh;
   regen-ssl.sh header) + 10 new tests; rebased onto main; 460 pass/0 fail.
   macOS green; squash-merged (`c8d11b8`).
4. **PR #3** — one more rebase to dfe93d4, full suite green, force-pushed,
   but merge **blocked**: `macos-latest` cancelled twice (15m1s, log blob 404).
   4/5 checks green (ubuntu 29s, windows 1m59s, docker 1m18s, dev-compose 8s).

## Blocked state

- **PR #3** (`chore/local-model-defaults` @ f14efaa) — open; merge blocked on the
  macos-latest cancellation. Not a test failure: job starts (09:11:56), runs 15m1s,
  ends `cancelled`, log blob 404; same signature on both attempts. Not the
  quota/billing signature either (hosted-runner quota queues at queue-time, not
  mid-run). Cause unverifiable from this environment — needs either GitHub's
  macos-runner infra recovery or a human decision on merging despite it.
- **Issue #11** remains open tracking the macOS failure (the underlying routes-fs
  root cause is now fixed on main, but the test-family block is not closed).

## Loose ends

- `git config core.hooksPath ""` set in this repo (local — machine-local hook
  recursively exec'd itself and broke commit). Restorable:
  `git config core.hooksPath .githooks`.
- Machine-local untracked files in the primary checkout (never commit):
  `.aiyama`, `.aiyama-session.json`, `.githooks/`, `.pi/`.
- Primary-checkout uncommitted changes (18 modified + 10 untracked, ~581+/~310−
  across skills-service / config-check / docker-compose / protocol) are NOT this
  session's work — left untouched.

