# OMP-Deck — Roadmap

> **Origin:** `growlf/omp-deck` — forked from `Shreyans13/omp-deck` (v0.6.1) on 2026-11-23
> **Parent chain:** `mcbarlowe/omp-deck` (v0.5.0, original, dead since May 2026) → `Shreyans13/omp-deck` (v0.6.1, last commit July 2026) → `marcelojmontanez/omp-deck` (v0.5.x bugfixes, last commit Oct 2026)

---

## Knowledge Base & Memory (2026-12-10)

> Scope: KB lint/git versioning/promote + memory manager + agent-side retrieval.
> **Boundary (user, explicit):** no local LLM models on this machine. Frank
> (`http://127.0.0.1:8787/v1`, external vLLM serving Inkling-2-Mini) serves chat
> only — `/v1/embeddings` → 404. No embeddings, no local rerank, no local GGUF.
> KB stays the curated llm-wiki; `thoughts/` stays ephemeral (never git-tracked);
> memory is a separate flat-markdown store. Prod omp-deck is a GUI with all CLI
> access (file read/edit/create/delete, config, sessions), never a read-only viewer.

### Done
- **KB lint** — `/api/kb/lint` + `KbView` LintPanel: unresolved links, frontmatter-error
  (unparseable), frontmatter-warning (missing `type`/`created`), orphans.
  Warning-level, not enforcement; thoughts/ subtree exempt. 6 tests green.
- **Git versioning of ~/kb** — local-only repo, no remotes/pushes (private).
  Baseline `116ca37` on local main; canonical tree clean (0 errors, 0 warnings after
  fixing one broken frontmatter file + adding `type`/`created` to 4 hub files).
  `.gitignore` excludes thoughts/, envs/ (external references), .omp/, `__pycache__`, .DS_Store.
- **Thoughts → KB promote** — CLI (`thoughts/thoughts.py promote`) + web (KbView promote
  button): atomic stub with frontmatter (`type: knowledge`, `created`, `promoted-from:`
  back-link, `updated`), idempotent `-2` suffix on slug collision. 6 tests green.
- **Memory manager** — deck-managed flat-markdown store: `facts/`, `sessions/`,
  `preferences/`, generated `index.md` hub. Server: `/memory/*` routes + `memory-service` +
  `memory-watcher` (live `memory_changed` broadcast); 9 tests green; web: MemoryView
  per-dir tree + promote flow.
- **Agent-side RAG (hook-only route)** — `~/.omp/agent/hooks/pre/rag.js`: queries
  `/api/kb/search` with the current prompt, injects top-3 hits as a hidden message
  (display:false, attribution:"agent"). Best-effort (deck down → skip; short prompt →
  skip; score < 5 dropped), 2.5s timeout, 100-entry prompt cache, re-entry-safe.
- **Roadmap visibility in the cockpit** — `/roadmap` route + read-only service + RoadmapView
  + NavRail entry; file re-read per request (no watcher); missing file → `{ exists: false }`;
  `OMP_DECK_ROADMAP_PATH` env override (prod: `$HOME/Projects/omp-deck/ROADMAP.md` inside the home mount).

Committed: memory manager (`62ced8e`), lint + promote (`2632504`), roadmap visibility
(`19a497a`), docs + project AGENTS.md (`5015028`). The hook-only RAG hook lives outside
the repo (`~/.omp/agent/hooks/pre/rag.js`, user-level) and is not commit-tracked.

### Deferred (with trigger)
- **QMD semantic search** — needs local embed + rerank models (~2 GB GGUF); off per
  boundary. Lex-only `qmd search` buys nothing `/api/kb/search` doesn't already give
  for a curated corpus. Revisit only if a remote embed endpoint or service comes up.
- **agent-side QMD MCP server** — same local-model cost; also the MCP registration
  path is unverified (github/gitlab are config-origin servers; `mcp.acpServers` is `[]`).
  Verify the registration path first.
- **LoRA** — trigger-gated: base migration settled → prompt-baseline gap proven
  (~3–4 prompt iterations, measured) → ≥1,000 curated sessions or ~20,000 curated pairs
  → cheap A/B on llama.cpp `--lora` vs pure-base, rollback tested. Billion-context
  cache hygiene is the stronger lever today.
- **Frontmatter enforcement** — warning-level now; consider a pre-commit hook or CI
  check once the tree is stable.

### Not doing (deliberately)
- **Cockpit-native QMD** — 2 GB GGUF + index maintenance coupled into the deck.
- **LanceDB / sqlite-vec** — two index systems for one curated corpus; `/api/kb/search`
  is already a 3-pass full-text over ~/kb.
- **Read-only viewer positioning** — prod is a GUI with all CLI access (see boundary).
- **Cockpit delete/move/rename for KB** — read/edit surface only for now.

---

## Current State (as of 2026-12-23)

- **Version:** 0.6.1 (from Shreyans13 fork) — direct-install conversion + two-way bridge prerequisites + watch-mode UX + session-disposed broadcast + plan-flows + starter-skills refresh — all merged to `main` (see below)
- **Base:** `mcbarlowe/omp-deck@ea2a34f` + Shreyans13's v0.6.0/v0.6.1 changes
- **Running on:** direct install — Bun server + SPA on 127.0.0.1:8788 (no Vite), state in `~/.omp-deck/`; server live on https://192.168.42.104:8788 (gate ON)
- **Dev stack:** direct host-side `bun run dev` (server + Vite on 5173, same agent home — nothing isolated) — the optional dev-in-container variant remains
- **Live verification 2026-12-19:** direct install executed; data moved to `~/.omp-deck/`, backup at `~/prod-data-backup-2026-12-19/` (see `docs/plans/deck-server-direct-install.md` + `-runbook.md`)
- **Two-way TUI ↔ GUI bridge:** design accepted 2026-12-19 — see `docs/plans/two-way-tui-gui-bridge.md` (not yet shipped)
- **Merged to main (2026-12-22/23):** PR #32 deck-server conversion (`4d07a8f`, squash) · PR #33 (`accd679`) · PR #34 honest-lease-guards (`681cdcd`) · PR #35 watch-mode UX re-land (`c6ea7ba`) · PR #36 session-disposed broadcast (`eb436bb`) · PR #37 plan-flows (`d35f181`) · PR #38 starter-skills refresh (`b4a71af`) · PR #39 workspace-remove fix (`e4acfb0`) · PR #40 docs-hygiene + GUI coverage (`c4c649d`) · PR #41 starter-extensions plannotator-kb (`30ccf41`). PRs #29/#30 closed unmerged.
- **Open item:** issue #24 — windows-latest CI roadmap-service test (path.resolve normalization vs verbatim env-var assertion; test-only fix — owner's call)
- **In flight:** nothing — `workspace-remove-modal-error` merged via PR #39 (`e4acfb0`); docs-hygiene merged via PR #40 (`c4c649d`). `plan-flows` and `skills-direct-install` branches deleted (local + remote).
- **Skills:** 115 native skills loaded, no API key required
- **Git remotes:** `origin` (this fork), `upstream` (Shreyans13/omp-deck)
- **Sync state (2026-12-23):** `main` == `origin/main` (`30ccf41`) — clean, pushed; no open PRs. All 12 stale remote branches + `docs-hygiene` + `workspace-remove-modal-error` deleted (local + remote, 2026-12-22, owner-authorized). Main checkout allows refs-only fetch + fast-forward sync — no rebase/merge without owner approval.

---

## Now — Executable Items (roadmap-runnable)

| # | Phase | Item | Status | Priority | Issue |
|---|---|---|---|---|---|
| 1.1 | Dev-in-container | Execute the dev-in-container plan — `docs/plans/dev-in-container.md` (critique log: `docs/plans/dev-in-container-critiques.md`) | DONE — PR #4 merged 2026-11-28 | P0 | — (none ticketed) |
| 1.2 | Dev-in-container hardening | `chore/dev-in-container-wip` — secret scrub, surgical source mounts, honest docs, autoStart off by default | DONE — PR #7 merged 2026-11-30 | P0 | — (none ticketed) |
| 1.3 | Workspace UI | Workspace UI — `docs/plans/workspaces/00-spec.md` + W0–W9.md (W0 recon: `docs/plans/workspaces-notes.md`). W0–W9 executed on disk (`46f6219` helpers → `e3ce228` P3 fixes, `e59d620` review fixes); acceptance 15/15 green (isolated stack, playwright); P3s + review findings resolved; PR #9 merged 2026-11-30 | DONE — PR #9 merged 2026-11-30 (`18dab0a`) | P0 | — (none ticketed) |

> Issue is `—`: issues are enabled — on 2026-12-10 nothing is open (no un-merged PRs, no open issues; `#6` closed and PR #3 merged on 2026-11-30/12-09). No roadmap row needed for either.

## Next Up — the very next thing

**KB & Memory work** — DONE (2026-12-10). `/api/kb/lint`, git versioning of ~/kb (baseline `116ca37`), thought→article promote, deck-managed memory store (`/memory/*`), agent-side RAG hook (user-level `~/.omp/agent/hooks/pre/rag.js`), and `/roadmap` cockpit route. Committed: memory manager (`62ced8e`), lint + promote (`2632504`), roadmap visibility (`19a497a`), docs + AGENTS.md (`5015028`).

**In flight (uncommitted, unpushed):** nothing. `workspace-remove-modal-error` merged (PR #39, `e4acfb0`).

**Decision points:** (1) session-type indicator for non-resumed sessions (deferred — no honest derivation); (2) provider-auth verification; (3) issue #24 — windows-latest CI roadmap-service test (test-only fix); (4) two-way TUI ↔ GUI bridge — accepted design, not shipped (token-auth gate pending owner authorization).

**Merge status (2026-11-30):** PR #9 (workspace UI) — MERGED (`18dab0a`, squash). PR #7 (dev-in-container hardening) — MERGED (`6799df8`). PR #8 (worktree picker + primary-checkout guard) — MERGED (`f0e0ac5`). PR #20 (guard fetch+merge allowlist) — MERGED (`ba596b6`). PR #21 (env-configurable dev dirs + launcher) — MERGED (`30ff995`). PR #22 (guard redirect-token fix) — MERGED (`0c0ca2d`). PR #19 (optional shared-password gate) — MERGED (`e294098`, closes #6).

**Merge status (2026-12-22/23):** PR #32 (deck-server conversion) — MERGED (`4d07a8f`, squash). PR #33 — MERGED (`accd679`). PR #34 (honest-lease-guards) — MERGED (`681cdcd`). PR #35 (watch-mode UX re-land) — MERGED (`c6ea7ba`). PR #36 (session-disposed broadcast) — MERGED (`eb436bb`). PR #37 (plan-flows) — MERGED (`d35f181`). PR #38 (starter-skills refresh) — MERGED (`b4a71af`). PRs #29 (guard-docker-allowlist) and #30 (live-session-hybrid) — closed unmerged. Issue #24 — open.

Followed by: item 1.4+ (whatever the human picks).

—

## Open Issues from All Forks

### From mcbarlowe/omp-deck #1 — "external-session live tails, safe session management"
**Status:** Shipped (commit `4f15a67`, 2026-11-26). 3 of 4 issues resolved; session-type indicator for non-resumed sessions deferred (no honest file-content derivation).

**Issues described:**
1. **No live updates** — resumed external sessions freeze at snapshot; no real-time tail of new messages/tool calls
2. **Title regression** — SDK's in-memory `sessionName` is empty for resumed sessions, sidebar falls back to truncated ID
3. **Row jumps to top** — resumed session incorrectly promoted to "live" sidebar section
4. **(truncated)** — session management stability

**Priority:** HIGH — this is the core usability gap for users who run `omp` from terminal and want to monitor from deck.

### From Shreyans13/omp-deck
No open issues (all closed or resolved).

### From marcelojmontanez/omp-deck
No open issues. Their work focused on bug fixes:
- RPC connection timing fixes
- UI thumbnail caching
- Optimistic message display
- Draft auto-save

### Open Forge Items (2026-12-23 reconcile — checked via `gh`)
- **#6** — CLOSED (2026-11-30): "LAN login validation for LAN-reachable omp-deck" — landed via PR #19 (`e294098`, optional shared-password gate). No roadmap row needed.
- **PR #3** — MERGED (2026-11-30, `fb5dd78`): "chore: local model defaults via OpenAI-compatible gateway" — `chore/local-model-defaults` → `main`, 4 files +14/−6, pins defaults to `llama.cpp/inkling-2-mini`, consistent with repo agent files.
- **PR #8** — MERGED (2026-11-30): "worktree picker + primary-checkout guard" — `35f57b1` → `f0e0ac5`, 1 commit, +330/−11.
- **PR #20** — MERGED (2026-11-30, `ba596b6`): "chore(hooks): allow git fetch + merge --ff-only on main-checkout allowlist".
- **PR #21** — MERGED (2026-11-30, `30ff995`): "feat(dev): env-configurable dev dirs + unified launcher, prod loopback default + auth gate".
- **PR #22** — MERGED (2026-12-09, `0c0ca2d`): "fix(guard): tolerate output-redirect tokens in flag-sensitive allowlist rules" + CI caps (25-min timeout, macOS retry, bash shell for test step).
- **PR #19** — MERGED (2026-11-30, `e294098`): "feat(auth): optional shared-password gate at the HTTP edge".
- **Issue #24** (open): windows-latest CI — roadmap-service test path.resolve vs verbatim env-var assertion (test-only fix, owner's call).
- No open PRs (`gh pr list` → `[]`); issue #24 open.

---

## Planned Work (reconciled 2026-12-23)

### In flight — nothing
- `workspace-remove-modal-error` merged (PR #39, `e4acfb0`); docs-hygiene merged (PR #40, `c4c649d`). No uncommitted WIP.

### Branch cleanup — done (2026-12-22)
- 12 merged/closed remote branches + `docs-hygiene` + `workspace-remove-modal-error` deleted (local + remote, owner-authorized 2026-12-22): `chore/dev-in-container-rework` (PR #21), `chore/dev-in-container-wip` (PR #7), `chore/guard-docker-allowlist` (PR #29, closed), `chore/local-model-defaults` (PR #3), `feat/agent-access-token` (PR #33), `feat/live-session-hybrid` (PR #30, closed), `fix/honest-lease-guards` (PR #34), `fix/install-md-stale-docs` (PR #16), `fix/lan-login-validation` (PR #19), `fix/prod-launcher-url` (PR #31), `livetail-blob` (PR #9), `session-note-2026-12-01` (PR #13). Remaining local branches: `main` + WIP/untracked-worktree work (untouched).

### Shipped — `feat/external-session-livetail`
**Source:** mcbarlowe/omp-deck #1 — merged 2026-11-30 (PR #9, `18dab0a`)
- [x] Implement real-time JSONL tail for external sessions (commit `4f15a67`)
- [x] Fix sidebar title display for resumed sessions (rawTitle fallback from file header, commit `4f15a67`)
- [x] Fix row ordering (external sessions excluded from the live section, commit `4f15a67`)
- [ ] Add session type indicator (local vs external) — badge exists in sidebar for resumed sessions; non-resumed indicator deferred (no honest file-content derivation) — STILL DEFERRED

### Pending — marcelojmontanez backports (`feat/merge-marceloj-fixes`)
**Source:** marcelojmontanez/omp-deck — mostly absorbed in v0.6.1, remainder still open
- [ ] RPC connection recovery fix (wait for recovered connection before asserting)
- [ ] UI: keep steering previews visible until native echo
- [ ] UI: retain queued message confirmations above working status
- [ ] UI: retain conversation DOM, release offscreen thumbnails
- [x] Sessions: confirmed fresh session creation — c33a947 (SDK-verified; phantom sessions disposed, 502 on create)
- [x] Images: bounded viewport cache for conversation images — c33a947 (image-cache.ts + LazyImage)
- [ ] Composer: optimistic messages before draft clearing
- [x] Drafts: auto-save with configuration opt-out — c33a947 (use-draft-autosave hook + per-session draft store; opt-out flag not confirmed in this evidence)
- [x] Drafts: persist opt-in drafts on owning machine — c33a947 (per-session draft store; migration script)

### Pending — provider-auth improvements (`feat/provider-auth-improvements`)
**Source:** Shreyans13 v0.6.0 — OAuth picker improvements already in v0.6.1; verify working and extend
- [ ] Verify subscription badge accuracy
- [ ] Test 401-recovery notification flow
- [ ] Consider adding more provider badges
- [ ] Fix placeholder API key detection edge cases

### Queued — verification
- [ ] Provider-auth verification (401-recovery flow, subscription badge accuracy)
- [ ] Session-type indicator for non-resumed sessions (no honest derivation — deferred)

### Pending — two-way TUI ↔ GUI bridge (design accepted 2026-12-19, not yet shipped)
**Source:** `docs/plans/two-way-tui-gui-bridge.md` — design doc; no code yet
- [ ] Token-auth gate change (repo-side prerequisite): accept a token on `/api/*` and `/ws` in place of the session cookie (WS ticket flow still to be decided)
- [ ] TUI-side skill pair `deck-create-session` / `deck-observe` (+ deck-events extension)
- [ ] Session-on-the-fly + plan/approval flow
- [ ] Gate change then bridge build; related: [deck-server-direct-install.md](./docs/plans/deck-server-direct-install.md)

---

## Our Intentions (from 2026-11-23 session, reconciled 2026-12-10)

### Immediate
1. **Fix the skills 401 error** — Already fixed in v0.6.1 (the Shreyans13 fork doesn't have the prelude.js bundler issue that mmnavarr's v0.5.0 had). Verify it stays fixed across SDK updates.
2. **Establish this fork as our primary** — Replace the old mmnavarr/omp-deck instance.

### Short-term (next 1-2 weeks)
3. **Implement external-session live tails** — ✅ DONE 2026-11-30, PR #9 (`18dab0a`). #1 missing feature shipped (real-time JSONL tail for external sessions); session-type indicator still deferred (no honest derivation).
4. **Backport marcelojmontanez's bug fixes** — Small, well-tested changes that improve stability.
5. **Add firewall rules** — Port 8788 and 5173 are already open.

### Medium-term (next 1-2 months)
6. **Telegram bridge hardening** — The Telegram bridge exists but needs testing and possibly fixes.
7. **Cron routines reliability** — The routines runner exists; needs stress testing.
8. **Kanban board polish** — Follow up on mcbarlowe's `kanban-polish-pr-plan.md` proposal.
9. **Knowledge base cockpit** — ✅ DONE 2026-12-10. KB lint/validation (`/api/kb/lint`), deck-managed memory store (`/memory/*`), agent-side RAG hook (user-level `~/.omp/agent/hooks/pre/rag.js`), `/roadmap` cockpit route. LoRA/QMD deferred (trigger-gated; see Knowledge Base & Memory section above).

### Long-term
10. **NPM publish** — Shreyans13 unpublished from npm; we should publish our fork.
11. **Docker image maintenance** — Keep the Dockerfile working with latest Bun and SDK.
12. **SDK version pinning strategy** — Decide how to handle `@oh-my-pi/pi-coding-agent` updates.

---

## Features We're NOT Pursuing

- **ompweb-style session management** — We already have ompweb (port 30177) for that.
- **omp-companion's auto-approve/spend tracking** — Already have omp-companion (port 4545) for that.
- **Plannotator Inbox** — Separate tool, already installed and working.
- **Desktop/Tauri packaging** — Out of scope; omp-deck is web-only.

---

## Fork Decision Matrix

| Fork | Version | Features | Activity | Decision |
|------|---------|----------|----------|----------|
| mcbarlowe/omp-deck | v0.5.0 | Basic | Dead (May 2026) | ❌ Base too old |
| Shreyans13/omp-deck | v0.6.1 | Onboarding, OAuth, updates | Dead (July 2026) | ✅ Selected as base |
| marcelojmontanez/omp-deck | v0.5.x | Bug fixes only | Dead (Oct 2026) | ✅ Backport fixes |
| SMUyang/omp-deck | fork | 1 commit | Negligible | ❌ |

---

## Maintenance Plan (2026-12-10)

- **Sync upstream monthly:** `git fetch upstream && git merge upstream/main` — as of 2026-12-10, `upstream/main` (`c7d15c1`) is fully contained in `origin/main` (`0c0ca2d`, PR #22); nothing to sync yet. Main checkout is strict-mode: refs-only fetch + fast-forward only; any non-fast-forward merge/rebase needs owner approval.
- **KB repo (`~/kb`):** daily lint via `/api/kb/lint` (warning-level), weekly `git add -A && git commit` of canonical-KB changes (thoughts/ subtree excluded by design).
- **`~/kb/AGENTS.md` + `~/kb/README.md` hubs** — keep hub indexes pointing at real articles after each promote.
- **Monitor Shreyans13:** They're an active dev (113 repos) — they may return to this project
- **Monitor marcelojmontanez:** Real person, may want to contribute
- **Monitor mcbarlowe:** Original author, may resume development
