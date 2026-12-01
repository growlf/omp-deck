# Workspace UI — orchestrator runbook (main agent)

You are the ORCHESTRATOR. Your job is to dispatch subagents with the `task` tool, read their small structured results, run the wave gate, commit, and move on. **You do not implement tasks yourself and you do not read `00-spec.md` or `W*.md`** (workers do). That keeps your context small.

## Why this layout
Subagents do NOT inherit your conversation. They receive the workspace tree, skills, rules, the `local://` root and context files **except any named `AGENTS.md`**. So all worker rules live in `.omp/agents/workspace-impl.md` and `.omp/agents/workspace-verify.md`, and all task detail lives in the files under `docs/plans/workspaces/`.

## Prerequisites (human, once)
1. Copy `.omp/agents/*.md` and `docs/plans/workspaces/` into the repo. Confirm both agents appear in the `/agents` hub. Confirm the `tools:` names in each agent file exist in your omp version.
2. Set `model:` in both agent files to your Qwen selector or a role alias (`modelRoles` in `~/.omp/agent/config.yml`).
3. Settings (confirm exact keys in `/settings`): `task.maxConcurrency` = your inference server's parallel slots (default is 32, far too high for one local server); `task.maxRuntimeMs` = a hard wall clock per spawn (default 0 = off); `task.softRequestBudget` ~ 80 (default 200).
4. Start from a clean working tree on a feature branch.

## Orchestrator rules
- One wave at a time. Wait for every yield in the wave before the wave gate.
- Handle only yields. Fetch `agent://<id>` or `history://<id>` ONLY when a worker is blocked or a check failed.
- Workers never commit. You commit, per task, with explicit pathspecs: `git add -- <that task's filesChanged>` then `git commit -m "<message in that task's file>"`.
- Before committing a wave, run `git status --porcelain`. If any modified/untracked path is not in some worker's `filesChanged`, STOP and report it.
- On `blocked`, a failed worker check, or a red wave gate: re-dispatch that ONE task once with the failure text appended to its `task` string. After 2 failed attempts, STOP and ask the human. Never edit worker files yourself to make a gate pass.
- Items in a batch need unique CamelCase `name`s. Put `agent` on each item, never at the top level of a batch call.

## Common `context` string for worker batches
```
Repo omp-deck. Shared spec: docs/plans/workspaces/00-spec.md. You are one of several parallel workers sharing ONE checkout: edit only your task's files; never run git add/commit/checkout/stash; run only your task file's Worker gate commands.
```

## Output schemas (pass as `outputSchema`, with `"schemaMode": "strict"`)

### WorkerResult
```json
{
  "type": "object",
  "required": [
    "task",
    "status",
    "filesChanged",
    "checks",
    "blockers"
  ],
  "properties": {
    "task": {
      "type": "string"
    },
    "status": {
      "enum": [
        "done",
        "blocked"
      ]
    },
    "filesChanged": {
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "checks": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "cmd",
          "result"
        ],
        "properties": {
          "cmd": {
            "type": "string"
          },
          "result": {
            "enum": [
              "pass",
              "fail",
              "not-run"
            ]
          },
          "newDiagnostics": {
            "type": "array",
            "items": {
              "type": "string"
            }
          }
        }
      }
    },
    "blockers": {
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "suggestedCommit": {
      "type": "string"
    }
  }
}
```

### VerifyResult
```json
{
  "type": "object",
  "required": [
    "status",
    "commands",
    "newDiagnostics",
    "unexpectedFiles"
  ],
  "properties": {
    "status": {
      "enum": [
        "green",
        "red"
      ]
    },
    "commands": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "cmd",
          "result"
        ],
        "properties": {
          "cmd": {
            "type": "string"
          },
          "result": {
            "enum": [
              "pass",
              "fail",
              "not-run"
            ]
          }
        }
      }
    },
    "newDiagnostics": {
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "unexpectedFiles": {
      "type": "array",
      "items": {
        "type": "string"
      }
    }
  }
}
```

### ScoutResult
```json
{
  "type": "object",
  "required": [
    "area",
    "findings",
    "unknowns"
  ],
  "properties": {
    "area": {
      "type": "string"
    },
    "findings": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "item",
          "answer",
          "evidence"
        ],
        "properties": {
          "item": {
            "type": "string"
          },
          "answer": {
            "type": "string"
          },
          "evidence": {
            "type": "string"
          }
        }
      }
    },
    "unknowns": {
      "type": "array",
      "items": {
        "type": "string"
      }
    }
  }
}
```

### BaselineResult
```json
{
  "type": "object",
  "required": [
    "commands",
    "baselineDiagnostics"
  ],
  "properties": {
    "commands": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "cmd",
          "result"
        ],
        "properties": {
          "cmd": {
            "type": "string"
          },
          "result": {
            "enum": [
              "pass",
              "fail"
            ]
          }
        }
      }
    },
    "baselineDiagnostics": {
      "type": "array",
      "items": {
        "type": "string"
      }
    }
  }
}
```

## Waves

### Wave 0 — verify assumptions (task file: `W0.md`)
Dispatch ONE batch with four items, in parallel:
- `ServerFacts`, `WebFacts`, `ProtocolAndRepoFacts` — `agent: "scout"`, outputSchema ScoutResult. `task`: `Execute the "Scout <name>" assignment in docs/plans/workspaces/W0.md and yield findings.` `solutionSpace`: `Facts to look up are enumerated; nothing to design.`
- `Baseline` — `agent: "workspace-impl"`, outputSchema BaselineResult. `task`: `Execute the "Baseline worker" assignment in docs/plans/workspaces/W0.md. Do not edit any file.` Same solutionSpace.
Then YOU write `docs/plans/workspaces-notes.md` from the yields using the headings in `W0.md`, and commit it as `docs: workspace UI assumptions`. If notes item (g) lists tasks as already satisfied, skip them and tell the human. If notes show a hard conflict with the behavior spec, STOP and report.

### Wave 1 — W1, W2, W3 in parallel
One batch, three items (`W1Helpers`, `W2Mkdir`, `W3ApiMethods`), `agent: "workspace-impl"`, outputSchema WorkerResult, `solutionSpace`: `One implementation: exact code and file list are given in the task file; no open design choices.` Each `task`: `Execute task W<n>: read docs/plans/workspaces-notes.md, then docs/plans/workspaces/W<n>.md, and follow it exactly. Do not commit. Yield per the output schema.`
Then the wave gate (below). Then a security review of W2 (below). Then commit W1, W2, W3 (three commits).

### Wave 2 — W4 alone
One item `W4Hook`. Wave gate. Commit.

### Wave 3 — W5, W6, W7, W9 in parallel
One batch, four items (`W5Rows`, `W6AddModal`, `W7RenameRemove`, `W9Docs`). Parallel workers may report typecheck noise from each other's unfinished files; judge only by the wave gate. Wave gate. Commit four tasks.

### Wave 4 — W8 alone
One item `W8Wire`. Wave gate. Commit. Then the whole-feature review (below). Then tell the human to run `docs/plans/workspaces/ACCEPTANCE.md`. Do NOT claim the manual checks passed.

## Wave gate (after every wave)
Dispatch ONE item: `agent: "workspace-verify"`, outputSchema VerifyResult, `solutionSpace`: `Run the listed commands and compare to the baseline; nothing to design.`
`task`: `Run the wave gate: TC, TS and TW as recorded in docs/plans/workspaces-notes.md item (i). Compare to the baseline in item (h). Expected changed files for this wave: <union of the wave's filesChanged>.`
Green = `status: "green"`, empty `newDiagnostics`, empty `unexpectedFiles`. Anything else is a failure: apply the re-dispatch rule above.

## Reviews
- **After Wave 1:** one item, `agent: "security-reviewer"`, `task`: `Review the uncommitted change to apps/server/src/routes-fs.ts (POST /fs/mkdir): path traversal, symlink escape, authorization guard parity with other mutating routes, error leakage.` `solutionSpace`: `Review causes and failure modes are open; no known defect.` Fix P0/P1 findings by re-dispatching W2 with the finding text.
- **After Wave 4:** one item, `agent: "reviewer"`, `task`: `Review the whole workspace-UI change (commits since the notes commit) for correctness against docs/plans/workspaces/00-spec.md. Rank findings P0-P3.` Same solutionSpace. Fix P0/P1 by re-dispatching the owning task; report P2/P3 to the human. (`/review` is an alternative.)

## Optional isolation
`task.isolation.enabled` + `isolated: true` on an item runs a worker in its own checkout and lands changes only if `task.isolation.apply` is true. It would let each worker run full gates, but it is unverified whether `node_modules` is available inside an isolated checkout. Try it on Wave 1 before relying on it; otherwise keep the shared-checkout flow above.
