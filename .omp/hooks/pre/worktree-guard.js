// Project-level: worktree-only guard — strict main-checkout read-only + edit guard.
//
// Strict mode (effective CWD is NOT a `.wt`/<slug> path — the main checkout):
//   - Shell-like tools (bash/sh/shell/exec/eval): allow ONLY the fixed read-only
//     allowlist — `git status`, `git worktree list`, `git worktree add`,
//     `gh pr view`, `gh pr checks`, `git log`, `git diff`, `git show`,
//     `git rev-parse`, `git describe`, `git ls-files`, `git blame`,
//     `git branch` (no mutating flags/positional args), and read-only unix
//     commands (`ls`, `find`, `grep`, `rg`, `cat`, `head`, `tail`, `wc`, `du`,
//     `stat`, `pwd`, `tree`, `which`, `file`, `jq`, `sort`, `uniq`, `comm`,
//     `cut`, `tr`, `nl`, `strings`, `date`, `seq`, `basename`, `realpath`,
//     `readlink`, `diff`, `sed`). Everything else → owner prompt (or fail closed).
//   - File-mutation tools (edit/write/ast_edit): the target must not resolve to a
//     file inside the repo root (a .wt worktree or an outside-repo path is allowed).
//
// Worktree mode (effective CWD IS a `.wt`/<slug> path):
//   - `git commit/push/merge/reset/stash` → owner prompt (or fail closed);
//     `gh pr merge` → owner prompt (or fail closed), anywhere.
//   - `gh pr create` → allowed with a note.
//   - File mutations are gated the same way (the main checkout stays off-limits).
//
// Never crashes the session: the handler is wrapped in try/catch, and any
// uncertainty about the tool shape, CWD or the target path returns null
// (no opinion — allow). Determined ops fail closed: if ctx.hasUI and
// ctx.ui.confirm are available the owner is asked; otherwise the op is blocked.
const SHELL_LIKE = new Set(["bash", "sh", "shell", "exec", "eval"]);
const EDIT_TOOLS = new Set(["edit", "write", "ast_edit"]);
const GIT_BLOCKED = new Set(["commit", "push", "merge", "reset", "stash"]);
const STRICT_REASON_BODY =
  "main checkout is read-only (strict mode): allowed — read-only commands (git status/worktree list/worktree add/log/diff/show/rev-parse/describe/ls-files/blame/branch, gh pr view/checks, ls/find/grep/rg/cat/head/tail/wc/du/stat/pwd/tree/which/file/jq/sort/uniq/comm/cut/tr/nl/strings/date/seq/basename/realpath/readlink/diff/sed). Everything else prompts the owner. Work in a .wt/<slug> worktree for writes.";
const WORKTREE_REASON_BODY =
  "PLAN.md (Phase 2 worktree-only rule): main is read-only — no commits/pushes/merges to main. Work in a .wt/<slug> worktree; ask the owner before touching the dirty main.";

function basename(p) {
  const s = String(p || "");
  const i = s.lastIndexOf("/");
  return i === -1 ? s : s.slice(i + 1);
}

function normalizeToolName(name) {
  const s = String(name || "");
  return s.startsWith("proxy_") ? s.slice("proxy_".length) : s;
}

function extractCommand(input) {
  if (!input || typeof input !== "object") return "";
  for (const key of ["command", "cmd", "script", "code"]) {
    const v = input[key];
    if (typeof v === "string" && v.trim()) return v;
  }
  return "";
}

// Split the raw command into shell segments on && || ; & | and newlines.
// Quoted strings are NOT honored here — a `git commit` inside quotes may be
// split oddly, but a real git action is never hidden by this.
function splitSegments(cmd) {
  return String(cmd).split(/(?:&&|\|\||[;&|\n])/);
}

// Quote-aware tokenizer for a single segment (quotes consumed, content kept).
function tokenize(segment) {
  const tokens = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < segment.length; i++) {
    const c = segment[i];
    if (inSingle) {
      if (c === "'") inSingle = false;
      else cur += c;
    } else if (inDouble) {
      if (c === '"') inDouble = false;
      else cur += c;
    } else if (c === "'") inSingle = true;
    else if (c === '"') inDouble = true;
    else if (c === " " || c === "\t") {
      if (cur) { tokens.push(cur); cur = ""; }
    } else cur += c;
  }
  if (cur) tokens.push(cur);
  return tokens;
}

function isAbsolutePath(p) {
  return p && (p[0] === "/" || /^[A-Za-z]:[\\/]/.test(p));
}

function resolvePath(base, target) {
  if (!target) return null;
  try {
    if (isAbsolutePath(target)) return target;
    if (!base) return null;
    const isWin = /^[A-Za-z]:[\\/]/.test(base);
    const sep = isWin ? "\\" : "/";
    const drive = isWin ? base.slice(0, 2) : "";
    const baseParts = base.split(/[\\/]+/).filter(Boolean);
    const parts = isWin ? baseParts.slice(1) : baseParts;
    for (const seg of String(target).split(/[\\/]+/)) {
      if (!seg || seg === ".") continue;
      if (seg === "..") { parts.pop(); continue; }
      parts.push(seg);
    }
    const joined = parts.join(sep);
    return isWin ? (drive + "\\" + joined).replace(/\\\\/g, "\\") : "/" + joined;
  } catch {
    return null;
  }
}

// CWD rule: a `.wt` path segment means this is a sanctioned worktree.
function isWorktreePath(p) {
  if (!p) return false;
  return String(p).split(/[\\/]+/).includes(".wt");
}

// Repo root for a session CWD: a .wt/<slug> checkout lives two levels below
// the repo root; the primary checkout IS the root.
function repoRootFor(cwd) {
  if (!cwd) return null;
  if (isWorktreePath(cwd)) return resolvePath(cwd, "../..");
  return cwd;
}

// Walk a git invocation's tokens (after the command name). Returns the
// subcommand, the optional nested subcommand (e.g. `worktree list`), and
// the optional -C <dir> override.
function parseGitInvocation(tokens) {
  let i = 0;
  let overrideDir = null;
  const valueOptions = new Set([
    "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--git-common-dir",
  ]);
  for (; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === "-C") {
      if (i + 1 < tokens.length) { overrideDir = tokens[i + 1]; i++; }
      continue;
    }
    if (valueOptions.has(t)) { i++; continue; } // option takes a separate value
    if (t.startsWith("-")) continue;             // bare flag or --key=value
    break;
  }
  const action = tokens[i] || null;
  const nested = tokens[i + 1] || null;
  return { action, nested, overrideDir };
}

function parseGhInvocation(tokens) {
  let sub1 = null;
  let sub2 = null;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.startsWith("-")) {
      if (!t.includes("=") && (t === "-R" || t === "--repo" || t === "-H" || t === "--hostname")) {
        i++; // flag takes a separate value
      }
      continue;
    }
    if (sub1 === null) { sub1 = t; continue; }
    sub2 = t;
    break;
  }
  return { sub1, sub2 };
}

// Extract the file target(s) from an edit/write/ast_edit tool input.
// Handles: hashline patch text (parses [PATH#TAG] headers), plain path/file_path
// objects, and `files` arrays. Returns raw path strings (may be relative).
function editTargets(input) {
  if (!input) return [];
  if (typeof input === "string") {
    const out = [];
    const re = /^\[([^#\]]+)#[0-9a-f]{4}\]\s*$/gm;
    let m;
    while ((m = re.exec(input)) !== null) out.push(m[1].trim());
    if (out.length) return out;
    const s = input.trim();
    return s ? [s] : [];
  }
  if (typeof input === "object") {
    const out = [];
    for (const key of ["file_path", "path", "target", "filePath", "file", "targetPath", "filepath", "input_file"]) {
      const v = input[key];
      if (typeof v === "string" && v.trim()) out.push(v.trim());
    }
    if (Array.isArray(input.files)) {
      for (const f of input.files) {
        if (typeof f === "string" && f.trim()) out.push(f.trim());
        else if (f && typeof f === "object") {
          const v = f.path || f.file_path || f.file || f.target;
          if (typeof v === "string" && v.trim()) out.push(v.trim());
        }
      }
    }
    return out;
  }
  return [];
}

function isInsideRepo(target, repoRoot) {
  if (!target || !repoRoot) return false;
  const t = String(target).replace(/\\/g, "/");
  const r = String(repoRoot).replace(/\\/g, "/").replace(/\/+$/, "");
  return t === r || t.startsWith(r + "/");
}

// Block (or prompt when a UI is available) a determined destructive op.
// Fails closed: if the prompt is unavailable or fails, the op is blocked.
async function gateDestructive(ctx, what, target, command, extraReason) {
  const reason = `${what} blocked (CWD: ${target}). ${extraReason || WORKTREE_REASON_BODY}`;
  if (ctx && ctx.hasUI === true && ctx.ui && typeof ctx.ui.confirm === "function") {
    try {
      const ok = await ctx.ui.confirm(
        `Allow ${what}?`,
        `${reason}\nCommand: ${command}\nAllow this anyway?`
      );
      if (ok === true) return null; // owner authorized — allow
    } catch {
      // prompt failed: fall through and block
    }
  }
  return { block: true, reason };
}


// ---- Strict-mode read-only allowlist -------------------------------------
// Output redirects (`>`, `>>`) outside quotes → block in strict mode. Input
// redirects (`<`) are fine — the action is a read.
function hasOutputRedirect(segment) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < segment.length; i++) {
    const c = segment[i];
    if (inSingle) { if (c === "'") inSingle = false; continue; }
    if (inDouble) { if (c === '"') inDouble = false; continue; }
    if (c === "'") inSingle = true;
    else if (c === '"') inDouble = true;
    else if (c === ">") return true;
  }
  return false;
}

// Read-only non-git command names allowed in strict mode.
const READ_ONLY_CMDS = new Set([
  "ls", "find", "grep", "rg", "cat", "head", "tail", "wc", "du", "stat",
  "pwd", "tree", "which", "file", "jq", "sort", "uniq", "comm", "cut",
  "tr", "nl", "strings", "date", "seq", "basename", "realpath", "readlink",
  "diff", "sed",
]);

// Commands that must not appear (or have flags stripped) in strict mode.
function isAllowedReadOnlyCommand(head, tokens) {
  if (!READ_ONLY_CMDS.has(head)) return false;
  if (head === "sed") {
    // In-place edits are forbidden — nothing else is.
    if (tokens.some((t) => t === "-i" || t.startsWith("-i.") || t.startsWith("--in-place"))) return false;
    return true;
  }
  if (head === "find") {
    // -exec/-ok/-delete/-fprintf/-fls/-fprint* write or remove; -print* is fine.
    if (tokens.some((t) =>
      t.startsWith("-exec") || t.startsWith("--exec") ||
      t.startsWith("-ok") || t.startsWith("--ok") ||
      t.startsWith("-delete") || t.startsWith("--delete") ||
      t.startsWith("-fls") || t.startsWith("--fls") ||
      t.startsWith("-fprint") || t.startsWith("--fprint")
    )) return false;
    return true;
  }
  if (head === "sort" || head === "uniq" || head === "comm") {
    // -o/--output writes a file.
    if (tokens.some((t) => t === "-o" || t === "-O" || t.startsWith("--output"))) return false;
    return true;
  }
  if (head === "diff") {
    // -o/--output writes a file.
    if (tokens.some((t) => t === "-o" || t === "-O" || t.startsWith("--output"))) return false;
    return true;
  }
  if (head === "tail") {
    // -f/--follow never exits.
    if (tokens.some((t) => t === "-f" || t.startsWith("--follow"))) return false;
    return true;
  }
  return true;
}

// git subcommands allowed read-only in strict mode. `branch` and `diff` have
// flag-sensitive rules; everything else listed is output-only to stdout.
const READ_ONLY_GIT = new Set([
  "status", "log", "show", "rev-parse", "describe", "ls-files", "blame",
]);

function isAllowedGitCommand(action, nested, tokens) {
  if (action === "worktree") return nested === "list" || nested === "add";
  if (action === "branch") {
    // bare `git branch` / `--list` / `--show-current` etc: no mutating flags,
    // no positional args (positional args would create or move a branch).
    for (const t of tokens) {
      if (t === "-c" || t === "--copy" || t === "-d" || t === "-D" || t.startsWith("--delete") ||
          t === "-f" || t === "--force" || t === "-m" || t === "-M" || t.startsWith("--move") ||
          t === "-r" || t === "-u" || t === "--unset-upstream") return false;
      if (!t.startsWith("-")) return false; // positional arg → creates/moves
    }
    return true;
  }
  if (action === "diff") {
    for (const t of tokens) {
      if (t === "-o" || t === "-O" || t.startsWith("--output")) return false;
    }
    return true;
  }
  return action ? READ_ONLY_GIT.has(action) : false;
}

export default function (pi) {
  if (!pi || typeof pi.on !== "function") return;

  pi.on("tool_call", async (event, ctx) => {
    try {
      if (!event || typeof event !== "object") return null;
      const toolName = normalizeToolName(event.toolName);

      // ---- File-mutation tools (edit / write / ast_edit) ------------------
      if (EDIT_TOOLS.has(toolName)) {
        const sessionCwd = ctx && typeof ctx.cwd === "string" && ctx.cwd ? ctx.cwd : null;
        if (!sessionCwd) return null; // cannot determine CWD — allow
        const repoRoot = repoRootFor(sessionCwd);
        if (!repoRoot) return null;
        for (const raw of editTargets(event.input)) {
          const target = resolvePath(sessionCwd, raw);
          if (!target) return null; // unresolvable — allow
          if (isWorktreePath(target)) continue; // sanctioned worktree — allow
          if (isInsideRepo(target, repoRoot)) {
            return await gateDestructive(
              ctx,
              `${toolName} ${raw}`,
              target,
              String(
                typeof event.input === "string"
                  ? event.input
                  : (event.input && (event.input.command || event.input.code || JSON.stringify(event.input))) || ""
              ),
              `Main checkout is read-only: ${raw} resolves inside the repo root (not a .wt worktree). Work in .wt/<slug>.`
            );
          }
          // Outside the repo — not a worktree-only concern — allow.
        }
        return null;
      }

      // ---- Shell-like tools ------------------------------------------------
      if (!SHELL_LIKE.has(toolName)) return null;

      const command = extractCommand(event.input);
      if (!command) return null;

      const sessionCwd = ctx && typeof ctx.cwd === "string" && ctx.cwd ? ctx.cwd : null;
      if (!sessionCwd) return null; // cannot determine CWD — allow, never block on uncertainty

      // Walk the command segment by segment, tracking the effective CWD
      // (leading `cd <dir>` segments override the session CWD).
      let cwd = sessionCwd;
      for (const seg of splitSegments(command)) {
        const tokens = tokenize(seg);
        if (!tokens.length) continue;

        if (!isWorktreePath(cwd) && hasOutputRedirect(seg)) {
          // Strict mode — no file writes via shell redirects.
          return await gateDestructive(ctx, seg.trim(), cwd, command, STRICT_REASON_BODY);
        }

        const head = basename(tokens[0]);
        if (head === "cd" || head === "pushd" || head === "popd") {
          const target = tokens[1];
          cwd = target ? resolvePath(cwd, target) : null; // unresolvable → unknown → allow below
          continue;
        }

        if (head === "git") {
          const { action, nested, overrideDir } = parseGitInvocation(tokens.slice(1));
          const effective = overrideDir != null ? resolvePath(cwd, overrideDir) : cwd;
          if (effective == null) return null; // cannot determine effective CWD — allow

          if (!isWorktreePath(effective)) {
            // Strict mode — main checkout: read-only allowlist or block/prompt.
            const isAllowed = action != null && isAllowedGitCommand(
              action, nested, tokens.slice(2)
            );
            if (isAllowed) continue;
            const what = action ? `git ${action}${nested ? " " + nested : ""}` : "git";
            return await gateDestructive(ctx, what, effective, command, STRICT_REASON_BODY);
          }
          // Worktree mode: destructive git ops fail closed; the rest allowed.
          if (action && GIT_BLOCKED.has(action)) {
            return await gateDestructive(ctx, `git ${action}`, effective, command);
          }
          continue;
        }

        if (head === "gh") {
          const { sub1, sub2 } = parseGhInvocation(tokens.slice(1));
          const effective = cwd;

          if (!isWorktreePath(effective)) {
            // Strict mode — main checkout: allowlist or block/prompt.
            const isAllowed = sub1 === "pr" && (sub2 === "view" || sub2 === "checks");
            if (isAllowed) continue;
            const what = sub1 && sub2 ? `gh ${sub1} ${sub2}` : "gh";
            return await gateDestructive(ctx, what, effective, command, STRICT_REASON_BODY);
          }
          // Worktree mode: gh pr merge always blocked; gh pr create allowed with note.
          if (sub1 === "pr" && sub2 === "merge") {
            return await gateDestructive(
              ctx,
              "gh pr merge",
              effective || "(unknown)",
              command,
              "gh pr merge is not allowed outside an explicit owner authorization. " + WORKTREE_REASON_BODY
            );
          }
          if (sub1 === "pr" && sub2 === "create") {
            return {
              additionalContext:
                "gh pr create is allowed (non-destructive), but it opens a PR — check PR state first (PLAN.md PR workflow: PR required, squash-merge, owner approval before merge). Do NOT merge without the owner's explicit go-ahead.",
            };
          }
          continue;
        }

        // Non-git/gh shell command.
        if (!isWorktreePath(cwd)) {
          // Strict mode — read-only allowlist or block/prompt.
          if (isAllowedReadOnlyCommand(head, tokens.slice(1))) continue;
          return await gateDestructive(ctx, head, cwd, command, STRICT_REASON_BODY);
        }
        // Worktree mode — allow.
      }

      return null;
    } catch {
      return null; // never crash the session — allow on any unexpected error
    }
  });
}
