# OMP-Deck — Roadmap

> **Origin:** `growlf/omp-deck` — forked from `Shreyans13/omp-deck` (v0.6.1) on 2026-11-23
> **Parent chain:** `mcbarlowe/omp-deck` (v0.5.0, original, dead since May 2026) → `Shreyans13/omp-deck` (v0.6.1, last commit July 2026) → `marcelojmontanez/omp-deck` (v0.5.x bugfixes, last commit Oct 2026)

---

## Current State (as of 2026-11-30)

- **Version:** 0.6.1 (from Shreyans13 fork)
- **Base:** `mcbarlowe/omp-deck@ea2a34f` + Shreyans13's v0.6.0/v0.6.1 changes
- **Running on:** localhost:8788 (server) + localhost:5173 (Vite frontend)
- **Dev stack (dev-in-container):** 127.0.0.1:8789 (server) + 127.0.0.1:5174 (Vite) — `docker-compose.dev.yml`, isolated from prod
- **Working on:** worktree `.wt/livetail-blob` — branch `livetail-blob`, the workspace-UI workstream (this worktree's purpose)
- **Skills:** 115 native skills loaded, no API key required
- **Git remotes:** `origin` (this fork), `upstream` (Shreyans13/omp-deck)

---

## Now — Executable Items (roadmap-runnable)

| # | Phase | Item | Status | Priority | Issue |
|---|---|---|---|---|---|
| 1.1 | Dev-in-container | Execute the dev-in-container plan — `docs/plans/dev-in-container.md` (critique log: `docs/plans/dev-in-container-critiques.md`) | DONE — PR #4 merged 2026-11-28 | P0 | — (none ticketed; #6 open) |
| 1.2 | Dev-in-container hardening | `chore/dev-in-container-wip` — secret scrub, surgical source mounts, honest docs, autoStart off by default | DONE — PR #7 merged 2026-11-30 | P0 | — (none ticketed; #6 open) |
| 1.3 | Workspace UI | Execute the workspace-UI plan — `docs/plans/workspaces/00-spec.md` + W0–W9.md (W0 recon: `docs/plans/workspaces-notes.md`). WIP commits `c33a947` (draft persistence, bounded image cache) + `f26adfd` (draft flush on switch) already merged. Plan tree still untracked at `omp-deck-workspaces-plan/` — copy into repo (`docs/plans/workspaces/` + `.omp/agents/*.md`) before orchestrator flow | NEXT — plan not yet executed; copy-into-repo is a pre-flight step | P0 | — (none ticketed; #6 open) |

> Issue is `—`: issues are now enabled — open `#6` (LAN login validation) is not ticketed in this table; add once it's picked up.

## Next Up — the very next thing

**Item 1.3 — Workspace UI** — in worktree `.wt/livetail-blob`, branch `livetail-blob` (the workspace-UI workstream; this worktree's purpose). `main` state (per merge 2026-11-30): branch `livetail-blob` fast-forwarded to `main` (`e48e594`); `c33a947` + `f26adfd` in `main`.

Execute the workspace-UI plan: `docs/plans/workspaces/00-spec.md` + W0–W9.md (W0 recon notes: `docs/plans/workspaces-notes.md`; `.omp/agents/workspace-impl.md` + `workspace-verify.md` not yet in the repo — `.omp/` is gitignored, needs a tracked home). The WIP commits are merged — do not re-implement; the work is W0–W9 on top of them.

**Merge status:** settings workspace-modal fixes (`chore/livetail-fixes` @ `f66e585`) remain unmerged (unpushed). PR #7 merged 2026-11-30 (`6799df8`) — server 204 pass / protocol 13 pass / tsc clean / root `bun test` 383 pass; CI run 46369134345 green — docker build + boot smoke, matrix OS, dev compose.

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
- [ ] Sessions: confirmed fresh session creation
- [ ] Images: bounded viewport cache for conversation images
- [ ] Composer: optimistic messages before draft clearing
- [ ] Drafts: auto-save with configuration opt-out
- [ ] Drafts: persist opt-in drafts on owning machine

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
