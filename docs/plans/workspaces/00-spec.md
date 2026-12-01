# Workspace Management UI — shared spec

Read-only reference for every task. Per-task instructions live in `W0.md` … `W9.md`. The human acceptance checklist is `ACCEPTANCE.md`. The orchestrator runbook is `README.md`.

## Status
An implementation of this feature already exists in the repo. This spec is for re-implementation and hardening by a small model. W0 diffs the spec against what exists and records which tasks are already satisfied in `docs/plans/workspaces-notes.md`; satisfied tasks are skipped, not rewritten.

## Context
Workspaces come from two env vars: `OMP_DECK_WORKSPACES` (comma-separated pinned paths) and `OMP_DECK_DEFAULT_CWD` (default workspace). Editing them by hand in Settings → Env is clunky. Goal: full CRUD in Settings → Workspaces — browse/add/remove workspaces, pin/unpin, set default, rename display labels.

## Architecture
The displayed list merges three sources:
1. `config.defaultCwd` (always shown, never removable)
2. `config.extraWorkspaces` (from `OMP_DECK_WORKSPACES`)
3. Session cwds (auto-discovered from existing sessions)

## UI
Three sections: **Default** (never removable), **Pinned** (persisted in `OMP_DECK_WORKSPACES`), **Recent** (discovered from sessions, not pinned).

Each row shows: label or derived name, full path (muted), session count, type badge, and context-specific actions (Pin/Unpin, Set default, Rename, Remove).

Add flow: a modal with two tabs.
- **Browse** — navigate via `api.browseDir()`, an Up button for the parent, and a "New folder" input that creates a directory via `POST /fs/mkdir`.
- **Type path** — manual path input plus a Validate button.

Rename: a modal. The label is stored in localStorage under `omp-deck:workspace-label:${normalizePath(cwd)}`. No server change.

## Behavior spec
- Classify each distinct normalized path, in priority order: equals default cwd → "default"; in pinned list → "pinned"; otherwise (from sessions) → "recent".
- **Set default X:** write `OMP_DECK_DEFAULT_CWD=X`. The previous default becomes pinned only if `OMP_DECK_DEFAULT_CWD` was explicitly set before the change (a deliberate choice, not the implicit server cwd) AND it is not already pinned. If X is already pinned, it stays pinned.
- Paths containing "," are rejected everywhere (they cannot be stored in the comma-separated env list).
- Paths are normalized (see `normalizePath` in W1) and de-duplicated on every write.
- Labels: an empty label clears the localStorage key.
- Before any env write, read the key's source. If it is "process env", disable the action buttons and show: "Set in the launching shell; changes here won't take effect." Writes go to the managed .env only.
- UI copy says "applies to new sessions" unless W0 proves the list updates live. (`docs/configuration.md` lists both vars as "next session".)

## Existing code to reuse (do not reimplement)
| Symbol | Location | Use |
|---|---|---|
| `api.browseDir(path)` | apps/web/src/lib/api.ts | directory listing |
| `api.listWorkspaces()` | apps/web/src/lib/api.ts | merged workspace list |
| `settingsApi.patchEnv()` | apps/web/src/lib/settings-api.ts | write env vars |
| `useStore.getState().refreshWorkspaces()` | apps/web/src/lib/store.ts | refresh after every write |
| `EnvTable` / `BridgeCard` | apps/web/src/views/SettingsView.tsx | layout and action-button patterns |
| `Modal`, `Badge`, `Button` | apps/web/src/components/ui/ | dialogs, badges, buttons |
| `deriveLabel(cwd)` | apps/server/src/routes.ts | default label |
| `isCwdAllowed()` | apps/server/src/routes-fs.ts | mkdir path validation |
| `WorkspaceEntry`, `ListWorkspacesResponse` | packages/protocol/src/index.ts | types |
| `DirBrowserModal` | search apps/web (exists in a sibling fork) | folder picker; reuse if present |

Locate by symbol name. W0 records the real signatures in the notes file.

## Non-goals (do NOT build)
- Server-side or cross-browser label sync
- Drag-and-drop reordering of pinned workspaces
- Bulk import/export of the workspace list
- Recursive/tree browsing (browse lists immediate children only, per `api.browseDir`)

## Conventions for every task
- **Notes file:** `docs/plans/workspaces-notes.md` (written in W0). Where notes and this spec disagree, notes win on symbol names, signatures and file paths; this spec wins on behavior. If the disagreement changes behavior, STOP and yield `blocked`.
- Reference code by symbol, never by line number.
- Never guess an API: grep for the symbol and read its real signature first. If a named symbol does not exist, STOP and yield `blocked`.
- Workers edit only the files listed under "Files" in their task file.
- **Workers never commit.** The orchestrator commits after the wave gate, using explicit pathspecs.
- **Gate commands** (defaults; W0 confirms the real ones in the notes file, item i):
  - TC = `bun run --filter '@omp-deck/protocol' typecheck && bun run --filter '@omp-deck/server' typecheck && bun run --filter '@omp-deck/web' typecheck`
  - TS = `cd apps/server && bun test`
  - TW = `cd apps/web && bun test`
- **"Green" means NO NEW diagnostics versus the baseline recorded in W0.**
- **Worker gate** = file-scoped checks the worker runs itself (own test file; typecheck output filtered to own files).
- **Wave gate** = TC/TS/TW over the whole repo, run by the `workspace-verify` agent after the wave.

## Task index
| ID | Title | Depends on | Wave | Files |
|---|---|---|---|---|
| W0 | Verify assumptions + baseline | — | 0 | docs/plans/workspaces-notes.md |
| W1 | Pure helpers + tests | W0 | 1 | apps/web/src/lib/workspace-list.ts(+test) |
| W2 | POST /fs/mkdir | W0 | 1 | apps/server/src/routes-fs.ts(+test) |
| W3 | API client methods | W0 | 1 | apps/web/src/lib/api.ts |
| W4 | Workspaces hook | W1, W3 | 2 | apps/web/src/views/settings/workspaces/useWorkspaces.ts |
| W5 | Row + section components | W4 | 3 | .../WorkspaceRow.tsx, WorkspaceSection.tsx |
| W6 | Add-workspace modal | W1, W3, W4 | 3 | .../AddWorkspaceModal.tsx (+DirBrowser.tsx) |
| W7 | Rename + remove modals | W1 | 3 | .../RenameLabelModal.tsx, ConfirmRemoveModal.tsx, apps/web/src/lib/workspace-labels.ts |
| W9 | Docs | W0 | 3 | docs/configuration.md |
| W8 | Wire into SettingsView | W5, W6, W7 | 4 | apps/web/src/views/SettingsView.tsx |
