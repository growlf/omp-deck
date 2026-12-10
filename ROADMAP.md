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
  `OMP_DECK_ROADMAP_PATH` env override (prod: `/home/bun/Projects/omp-deck/ROADMAP.md`).

Committed: memory manager (`62ced8e`), lint + promote (`2632504`),
docs + project AGENTS.md (this file). The hook-only RAG hook lives outside the repo
(`~/.omp/agent/hooks/pre/rag.js`, user-level) and is not commit-tracked.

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

## Current State (as of 2026-11-30)

- **Version:** 0.6.1 (from Shreyans13 fork)
- **Base:** `mcbarlowe/omp-deck@ea2a34f` + Shreyans13's v0.6.0/v0.6.1 changes
- **Running on:** localhost:8788 (server) + localhost:5173 (Vite frontend)
- **Dev stack (dev-in-container):** 127.0.0.1:8789 (server) + 127.0.0.1:5174 (Vite) — `docker-compose.dev.yml`, isolated from prod
- **Working on:** worktree `.wt/livetail-blob` — branch `livetail-blob` @ `edb1409` (squash-merged into `main` via PR #9); this worktree's purpose (workspace UI) is DONE. PR #9 merged 2026-11-30 (`18dab0a`); `main` = `18dab0a`.
- **Skills:** 115 native skills loaded, no API key required
- **Git remotes:** `origin` (this fork), `upstream` (Shreyans13/omp-deck)

---

## Now — Executable Items (roadmap-runnable)

| # | Phase | Item | Status | Priority | Issue |
|---|---|---|---|---|---|
| 1.1 | Dev-in-container | Execute the dev-in-container plan — `docs/plans/dev-in-container.md` (critique log: `docs/plans/dev-in-container-critiques.md`) | DONE — PR #4 merged 2026-11-28 | P0 | — (none ticketed; #6 open) |
| 1.2 | Dev-in-container hardening | `chore/dev-in-container-wip` — secret scrub, surgical source mounts, honest docs, autoStart off by default | DONE — PR #7 merged 2026-11-30 | P0 | — (none ticketed; #6 open) |
| 1.3 | Workspace UI | Workspace UI — `docs/plans/workspaces/00-spec.md` + W0–W9.md (W0 recon: `docs/plans/workspaces-notes.md`). W0–W9 executed on disk (`46f6219` helpers → `e3ce228` P3 fixes, `e59d620` review fixes); acceptance 15/15 green (isolated stack, playwright); P3s + review findings resolved; PR #9 merged 2026-11-30 | DONE — PR #9 merged 2026-11-30 (`18dab0a`) | P0 | — (none ticketed; #6 open) |

> Issue is `—`: issues are now enabled — open `#6` (LAN login validation) is not ticketed in this table; PR #3 (local model defaults) is not in this roadmap either; both flagged in "Open Forge Items" below.

## Next Up — the very next thing

**Item 1.3 — Workspace UI** — DONE. In worktree `.wt/livetail-blob`, branch `livetail-blob` (the workspace-UI workstream; this worktree's purpose). W0–W9 executed, acceptance 15/15 green (isolated stack @ 8740), P3s + review findings (M1 handleValidate race, M2 useWorkspaces test coverage) resolved in `e59d620`. Fresh-context re-review: MERGE-READY. PR #9 merged 2026-11-30 (`18dab0a`, 19 commits squashed). `main` = `18dab0a`.

Execute the workspace-UI plan: `docs/plans/workspaces/00-spec.md` + W0–W9.md (W0 recon notes: `docs/plans/workspaces-notes.md`; `.omp/agents/workspace-impl.md` + `workspace-verify.md` now tracked-visible (un-ignored under `.omp/agents/`); plan tree untracked at `docs/plans/workspaces/` + duplicate at `omp-deck-workspaces-plan/`). Do not re-implement W0–W9; the work is delivery + verification.

**Merge status:** PR #9 (workspace UI) — MERGED 2026-11-30 (`18dab0a`, squash, 19 commits, head `edb1409` before squash). Settings workspace-modal fixes (`chore/livetail-fixes` @ `f66e585`) remain unmerged (unpushed). PR #7 merged 2026-11-30 (`6799df8`) — server 204 pass / protocol 13 pass / tsc clean / root `bun test` 383 pass; CI run 46369134345 green. PR #8 merged 2026-11-30 (`f0e0ac5`) — worktree picker + primary-checkout guard.

Followed by: item 1.4+ (whatever the human picks after workspace-UI).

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

### Open Forge Items (2026-11-30 reconcile — not yet ticketed/linked)
- **#6** (open issue: "LAN login validation for LAN-reachable omp-deck" — enhancement, Backlog, no assignees) — no roadmap row; needs a decision (ticket or reject). Not a dependency of item 1.3.
- **PR #3** (open: "chore: local model defaults via OpenAI-compatible gateway" — `chore/local-model-defaults` → `main`, 4 files +14/−6, split out of `feat/external-session-livetail`, mergeable_state dirty, draft=false) — no roadmap row; not a dependency of 1.3; only coupling = pins defaults to `llama.cpp/inkling-2-mini`, consistent with repo agent files.
- **PR #8** (merged 2026-11-30: "worktree picker + primary-checkout guard" — `35f57b1` → `f0e0ac5`, 1 commit, +330/−11) — now in `main`; surfaced in Current State above.

---

## Planned Branches (ready to create)

### `feat/external-session-livetail`
**Source:** mcbarlowe/omp-deck #1
**What:** Fix live tailing for sessions owned by external omp processes.
**Tasks:**
- [x] Implement real-time JSONL tail for external sessions (commit `4f15a67`)
- [x] Fix sidebar title display for resumed sessions (rawTitle fallback from file header, commit `4f15a67`)
- [x] Fix row ordering (external sessions excluded from the live section, commit `4f15a67`)
- [ ] Add session type indicator (local vs external) — badge exists in sidebar for resumed sessions; non-resumed indicator deferred (no honest file-content derivation)

### `feat/merge-marceloj-fixes`
**Source:** marcelojmontanez/omp-deck
**What:** Backport useful bug fixes.
**Tasks:**
- [ ] RPC connection recovery fix (wait for recovered connection before asserting)
- [ ] UI: keep steering previews visible until native echo
- [ ] UI: retain queued message confirmations above working status
- [ ] UI: retain conversation DOM, release offscreen thumbnails
- [x] Sessions: confirmed fresh session creation — c33a947 (SDK-verified; phantom sessions disposed, 502 on create)
- [x] Images: bounded viewport cache for conversation images — c33a947 (image-cache.ts + LazyImage)
- [ ] Composer: optimistic messages before draft clearing
- [x] Drafts: auto-save with configuration opt-out — c33a947 (use-draft-autosave hook + per-session draft store; opt-out flag not confirmed in this evidence)
- [x] Drafts: persist opt-in drafts on owning machine — c33a947 (per-session draft store; migration script)

### `feat/provider-auth-improvements`
**Source:** Shreyans13 v0.6.0
**What:** OAuth provider picker improvements already in v0.6.1. Verify working and extend.
**Tasks:**
- [ ] Verify subscription badge accuracy
- [ ] Test 401-recovery notification flow
- [ ] Consider adding more provider badges
- [ ] Fix placeholder API key detection edge cases

---

## Our Intentions (from 2026-11-23 session)

### Immediate
1. **Fix the skills 401 error** — Already fixed in v0.6.1 (the Shreyans13 fork doesn't have the prelude.js bundler issue that mmnavarr's v0.5.0 had). Verify it stays fixed across SDK updates.
2. **Establish this fork as our primary** — Replace the old mmnavarr/omp-deck instance.

### Short-term (next 1-2 weeks)
3. **Implement external-session live tails** — This is the #1 missing feature that would make omp-deck the clear winner over ompweb and omp-companion.
4. **Backport marcelojmontanez's bug fixes** — Small, well-tested changes that improve stability.
5. **Add firewall rules** — Port 8788 and 5173 are already open.

### Medium-term (next 1-2 months)
6. **Telegram bridge hardening** — The Telegram bridge exists but needs testing and possibly fixes.
7. **Cron routines reliability** — The routines runner exists; needs stress testing.
8. **Kanban board polish** — Follow up on mcbarlowe's `kanban-polish-pr-plan.md` proposal.
9. **Knowledge base cockpit** — Build on mcbarlowe's `kb-cockpit.md` proposal.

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

## Maintenance Plan

- **Sync upstream monthly:** `git fetch upstream && git merge upstream/main`
- **Monitor Shreyans13:** They're an active dev (113 repos) — they may return to this project
- **Monitor marcelojmontanez:** Real person, may want to contribute
- **Monitor mcbarlowe:** Original author, may resume development
