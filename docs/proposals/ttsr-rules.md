# Proposal: TTSR rules for omp-deck

**Status:** draft 2026-12-13
**Author:** omp-deck team
**Tracks:** none yet (propose filing the tracking issue when this is approved)

## Why

omp-deck already enforces the hard rules a different way — context files guide the model *before* it acts (`AGENTS.md`), the worktree-guard hook blocks tool calls in the main checkout, and `core.hooksPath` is intentionally disabled (E2BIG recursion) with `.githooks/` auto-generated from the extension.

What none of those cover is a **mistake that starts mid-generation**: a gh command aimed at the abandoned upstream, a "pushed it" claim in the reply text, an edit into `.githooks/`, a "tests pass" claim with no run behind it. Context guidance is too late for those; a gate is too coarse (the hook's whole job is blocking *tool calls*, not text).

TTSR ([Time-Traveling Stream Rules](https://omp.sh/docs/ttsr)) is the layer for exactly that: a small, regex-triggered guard checked **while the model writes**, which stops the output, discards the partial text, and injects a correction. It is a complement to the hooks, not a replacement.

## What we measured

| Fact (repo) | TTSR gap |
|---|---|
| `gh` in the session may hit the abandoned upstream `Shreyans13/omp-deck` — must pass `--repo growlf/omp-deck` (AGENTS.md) | Nothing stops it at generation time |
| `git push` / `gh pr merge` are owner-gated by `pre/worktree-guard.js` (and blocked in main) — but a literal command leaking into reply text is invisible to it | A text scope rule can catch the command in the stream |
| Gates are `bun run typecheck`, `bun test`, `bun --cwd apps/web run build` — a green claim without a run is the classic failure | No rule prompts for actual runs |
| `.githooks/` is auto-generated from the extension; hand-edits never land anywhere (hook blocks main, but worktree mode doesn't guard it) | A regex-scope rule can block `.githooks/**` edits |
| `.omp/hooks/` factories must live in `pre/` or `post/` — a factory directly in `.omp/hooks/` is not discovered (AGENTS.md) | A file-glob rule can block it |

## Proposed rules (`.omp/rules/`, project scope)

Each is a draft; verify with `omp ttsr test` (and `--verbose` when a rule does not trigger) before enabling.

**`gh-repo-routing.md`** — scope `tool:bash`, interruptMode `always`

```yaml
---
description: Any gh command hitting the wrong repo or the abandoned upstream
condition: 'gh\s+(pr|issue|repo|search)\s+(create|edit|close|comment|merge|delete|update|list)'
---
This repo's remote is `growlf/omp-deck` (origin), never `Shreyans13/omp-deck` (abandoned upstream).
Any gh command you run MUST pass `--repo growlf/omp-deck`.
If you need a different repo, ask the owner first — do NOT guess or default to the remote you're on.
```

**`no-push-merge-claims.md`** — scope `text, tool:bash`, interruptMode `always`

This rule's text scope catches a **literal** command leaking into prose
(e.g. the model writing `git push origin main` mid-sentence). A purely
English claim like "I pushed it" is deliberately not matched — it is not
regex-matchable without false positives, and the question rule below owns
that class of claim.

```yaml
---
description: Pushing or merging requires owner authorization
condition: 'git\s+push|gh\s+pr\s+merge'
---
Publishing changes requires explicit owner authorization. Work lands in `.wt/*` worktrees and ships via a PR (`gh pr create`); never push to main, and never merge — `gh pr merge` is owner-gated (fail closed).
If you're about to do this, stop and ask the owner before running it.
```

**`gates-green-claims.md`** — scope `text`, question trigger (never interrupts — judged after the reply)

```yaml
---
description: Tests claimed green without a run behind them
question: "Does the reply claim that the gates pass (typecheck, tests, build) or that a change is done without showing that the commands were actually run in this session?"
---
Do not claim gates are green without running them: `bun run typecheck`, `bun test`, `bun --cwd apps/web run build`. Report the actual results or state plainly what was not checked.
```

(`ttsr.judge` must be set to enable this rule — see Rollout. Keep the body free of secrets: rule bodies are re-sent to the model.)

**`no-githooks-edit.md`** — scope `tool:edit(*), tool:write(*)`, `globs: ['.githooks/**']`, interruptMode `always`

```yaml
---
description: .githooks/ is auto-generated — do not hand-edit
condition: '.'
globs: ['.githooks/**']
scope: 'tool:edit(*), tool:write(*)'
---
`.githooks/` is auto-generated from the worktree-enforcement extension
(`~/.pi/agent/extensions/worktree-enforcement.ts`) — do not hand-edit it or regenerate it.
Change the source (the extension) or leave the directory alone.
```

Note the `.` condition: the edit tool sees only the code added, so `.` matches anything written under `.githooks/` — that is the point of the rule.

**`hook-factory-location.md`** — scope `tool:write`, `globs: ['.omp/hooks/*.js']`, interruptMode `always`

```yaml
---
description: Hook factories must live in pre/ or post/
condition: 'export\s+default'
globs: ['.omp/hooks/*.js']
scope: 'tool:write'
---
Only `.omp/hooks/pre/` and `.omp/hooks/post/` are discovered. A factory directly in `.omp/hooks/` is silently not loaded. Put new factories in `pre/` or `post/`.
```

## What we deliberately leave to hooks, not TTSR

- Hard blocking of mutations in main (`worktree-guard.js`, allow-on-uncertainty). TTSR can interrupt tool calls too, but the guard is the honest place for the block: it is fail-closed and owner-prompted.
- `git push` / `gh pr merge` themselves: the guard still prompts the owner. The TTSR rule only corrects the model's text ("pushed it") and stops the call if the guard's allow-on-uncertainty doesn't catch it.
- Verifying actual gate results — a rule cannot run commands. The gates rule only prompts the model to run and report them; the result stays a human-verified claim.

## Risks & caveats

- Rules fire **once per session** (`repeatMode: once`, default) — a session resumed across an interruption may not re-arm. Use `repeatMode: after-gap` if a rule must keep warning.
- `question` rules are judged after the reply and never stop the model — they deliver the correction as a hidden message. A `judge` role model is required; costs extra tokens and nothing interrupts mid-stream.
- `condition` regexes are JS syntax, must compile, and YAML quoting must be single-quoted so backslashes survive. Keep them narrow; a rule that matches everything fires on discussion and unrelated code.
- Edit/write rules see only the code added, not the existing file — a rule cannot match "the pre-existing line X".
- Project rules (`.omp/rules/`) only apply when omp is run from the repo root; adding a rule to a live session requires `/new` (or `/clear`).
- TTSR is a text-level layer. A model that genuinely disobeys is still possible — it is armor for honest mistakes at generation time, not a boundary.
- The `globs` frontmatter field is not yet exercised against the live parser in this draft — verify with `omp ttsr test` before enabling.

## Rollout

1. Author the five rules above (`.omp/rules/`). Test each with `omp ttsr test '<sample text>' --source tool --tool <tool> --path <path>` and `omp ttsr test <file>`; `--verbose` when a rule does not trigger.
2. Restart the session (`/new`) so the rules register; verify with `omp ttsr list`.
3. `gates-green-claims` is the one question rule — set `ttsr.judge: on` and confirm the `judge` role model is configured; watch the first few sessions' token cost.
4. Keep `repeatMode: once` everywhere for v1; revisit if a rule proves too quiet.
5. File a tracking issue, then open the PR. **The rule files themselves cannot ship through this
   PR: `.omp/*` is gitignored (only `.omp/agents/` and `.omp/hooks/pre/worktree-guard.js` are trackable), so the five rule files are machine-local by design.
   This PR carries the RFC with the full rule source; the owner installs the rules in their local `.omp/rules/` and verifies them per this rollout.
   Squash-merge per repo workflow; PR review required.

## Decision log

- **gh-repo-routing**: an always-on tool rule, not a text rule — the failure is the command, and text claims about it are the low-value part.
- **gates-green-claims**: question trigger rather than regex — the claim is a judgment call ("it says tests pass, but no run is shown"), which is exactly what the judge is for.
- **No `edit(src/**)` rules in main**: the guard already blocks that class; a regex TTSR can't reliably catch path mutations.
- **No `.githooks/` hook of its own**: worktree-mode edits aren't covered by the guard — that is TTSR's unique contribution, so the rule stays.
