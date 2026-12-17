// Project-level: worktree-only guard — strict main-checkout read-only + edit guard.
//
// Strict mode (effective CWD is NOT a `.wt`/<slug> path — the main checkout):
//   - Shell-like tools (bash/sh/shell/exec/eval): allow ONLY strictly read-only
//     commands — git output-only subcommands (status/log/show/diff/rev-parse/
//     describe/ls-files/blame/grep/ls-tree/for-each-ref/rev-list/show-ref/
//     name-rev/shortlog/stash list/worktree list/worktree add/branch (list-only)/
//     tag (list-only)/config (--list/--get/--get-all/--get-regexp)/fetch (refs-only)/
//     merge --ff-only (fast-forward sync)), read-only gh
//     subcommands (pr view/checks/diff/status/list, issue list/view, auth status,
//     repo view, search, run list/view, release view, label list, milestone
//     list/view, workflow list/view, api GET-only), read-only unix commands
//     (`ls`, `find`, `grep`, `rg`, `cat`, `head`, `tail`, `wc`, `du`,
//     `stat`, `pwd`, `tree`, `which`, `file`, `jq`, `sort`, `uniq`, `comm`,
//     `cut`, `tr`, `nl`, `strings`, `date`, `seq`, `basename`, `realpath`,
//     `readlink`, `diff`, `sed`), and `git worktree add` (the sanctioned way to
//     create a worktree) — plus prod-stack inspection and lifecycle management:
//     `docker`/`docker compose` `ps`/`inspect`/`images`/`top`/`logs` (no --follow)
//     and `up`/`start`/`stop`/`restart`/`down` (`up`: no --build, `--pull`
//     only as `--pull never`; `down`: no --volumes; `start`/`stop`/`restart`:
//     no flag checks — those subcommands have no real forbidden flags).
//     Bare `up` is allowed and pulls missing images. Unknown flags before the
//     subcommand fail closed (never a bypass). Everything else
//     (`config`/`build`/`pull`/`exec`/`run`/`system`/`rm`, …) stays blocked.
//     Output redirects that write a file are forbidden.

//     Read-only commands are never prompted.
//     Anything that might cause a file change → blocked with a worktree-creation
//     directive (never an owner prompt).
//   - File-mutation tools (edit/write/ast_edit): the target must not resolve to a
//     file inside the repo root. A .wt worktree or an outside-repo path is allowed.
//   - A determined change attempt on main is answered with a directive: create a
//     fresh `.wt/<slug>` worktree on a new branch and do the change there.
//
// Worktree mode (effective CWD IS a `.wt`/<slug> path):
//   - All changes inside the worktree are allowed: git commit/branch/stash/
//     reset/merge/rebase/checkout/switch/worktree/tag/fetch/pull, gh pr create
//     (with a note), and file mutations anywhere — the main checkout stays off-limits.
//   - Only remote/shared-state ops are owner-gated: `git push` and `gh pr merge`.
//
// Never crashes the session: the handler is wrapped in try/catch, and any
// uncertainty about the tool shape, CWD or the target path returns null
// (no opinion — allow). Determined ops fail closed: strict-mode file changes
// are blocked with a worktree-creation directive (never an owner prompt);
// worktree-mode shared-state ops are owner-gated.
const SHELL_LIKE = new Set(["bash", "sh", "shell", "exec", "eval"]);
const EDIT_TOOLS = new Set(["edit", "write", "ast_edit"]);
// Remote/shared-state git actions that stay owner-gated even inside a worktree.
const GIT_BLOCKED = new Set(["push"]);
const STRICT_REASON_BODY =
  "main checkout is read-only (strict mode): allowed — strictly read-only commands (git status/log/show/diff/rev-parse/describe/ls-files/blame/grep/ls-tree/for-each-ref/rev-list/show-ref/name-rev/shortlog/stash list/worktree list/worktree add/branch list-only/tag list-only/config --list|--get|--get-all|--get-regexp, fetch (refs-only)/merge --ff-only (fast-forward sync), gh pr view/checks/diff/status/list, gh issue list/view, gh auth status, gh repo view, gh search, gh run list/view, gh release view, gh label list, gh milestone list/view, gh workflow list/view, gh api GET-only, docker ps/inspect/images/top/logs (no --follow), docker compose ps/inspect/top/images/logs (no --follow) + up/start/stop/restart/down (up: no --build, --pull only as --pull never; down: no --volumes), ls/find/grep/rg/cat/head/tail/wc/du/stat/pwd/tree/which/file/jq/sort/uniq/comm/cut/tr/nl/strings/date/seq/basename/realpath/readlink/diff/sed). Everything that might cause a file change → create a fresh .wt/<slug> worktree on a new branch (git worktree add .wt/<slug> -b <branch>) and do the change there — never in main.";

const WORKTREE_REASON_BODY =
  "PLAN.md (Phase 2 worktree-only rule): main is read-only — no commits/pushes/non-fast-forward merges to main (fast-forward syncs allowed). Work in a .wt/<slug> worktree; ask the owner before touching the dirty main.";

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

// Split a raw command into shell segments on && || ; & | and newlines —
// honoring quotes and redirects, so a pipe inside a --jq '{...|...}' string or
// `2>&1` does NOT split. Quoted strings are kept in the segment (the tokenizer
// strips them); redirects stay attached to their segment.
function splitSegments(cmd) {
  const segments = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  const s = String(cmd);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inSingle) {
      cur += c;
      if (c === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      cur += c;
      if (c === '"') inDouble = false;
      continue;
    }
    if (c === "'") { cur += c; inSingle = true; continue; }
    if (c === '"') { cur += c; inDouble = true; continue; }
    if (c === "\\" && i + 1 < s.length) { cur += c + s[i + 1]; i++; continue; }
    const two = s.slice(i, i + 2);
    if (two === "&&" || two === "||") { segments.push(cur); cur = ""; i++; continue; }
    if (two === ">>" || two === ">&" || two === "<&" || two === "&>") { cur += two; i++; continue; }
    if (c === "&") { segments.push(cur); cur = ""; continue; }
    if (c === "|") {
      if (cur.endsWith(">")) { cur += c; continue; } // >| force-overwrite — a redirect, not a pipeline
      segments.push(cur); cur = ""; continue;
    }
    if (c === ";" || c === "\n") { segments.push(cur); cur = ""; continue; }
    if (c === "<" || c === ">") { cur += c; continue; }
    cur += c;
  }
  if (cur.trim()) segments.push(cur);
  return segments;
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
    const re = /^\[([^#\]]+)#[0-9a-fA-F]{4}\]\s*$/gm;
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

// Strict main-checkout block: blocked outright with a worktree-creation
// directive — never an owner prompt (read-only must just work; changes
// must happen in a worktree).
function blockStrict(what, target, extraReason) {
  const reason = `${what} blocked (CWD: ${target}). ${extraReason || STRICT_REASON_BODY}`;
  return { block: true, reason };
}

// Output redirects that WRITE A FILE → block in strict mode. Allowed:
// fd-duplication redirects (`2>&1`, `>&2`, `>&-`) and redirecting to /dev/null
// (output discarded — no file change). Input redirects (`<`) are fine — a read.
function hasOutputRedirect(segment) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < segment.length; i++) {
    const c = segment[i];
    if (inSingle) { if (c === "'") inSingle = false; continue; }
    if (inDouble) { if (c === '"') inDouble = false; continue; }
    if (c === "'") { inSingle = true; continue; }
    if (c === '"') { inDouble = true; continue; }
    if (c === "\\") { i++; continue; }
    if (c !== ">") continue;
    let j = i + 1;
    let op = ">";
    if (segment[j] === ">") { op = ">>"; j++; }
    else if (segment[j] === "&") { op = ">&"; j++; }
    while (j < segment.length && /\s/.test(segment[j])) j++;
    let target = "";
    let tQuote = null;
    for (; j < segment.length; j++) {
      const tc = segment[j];
      if (tQuote) {
        if (tc === tQuote) { tQuote = null; break; }
        target += tc;
        continue;
      }
      if (tc === "'" || tc === '"') { tQuote = tc; continue; }
      if (tc === "\\") { j++; target += segment[j] || ""; continue; }
      if (/[\s;&|]/.test(tc)) break;
      target += tc;
    }
    const targetClean = target.replace(/\\/g, "").replace(/\/+$/, "");
    if (op === ">&") {
      // fd-dup (`2>&1`, `>&2`, `>&-`) — no file change.
      if (/^[\d-]+$/.test(targetClean)) continue;
      return true; // '>&' with a file-ish target — treat as unsafe
    }
    // `>` / `>>` — file target. /dev/null is safe (output discarded).
    if (targetClean === "/dev/null" || targetClean.endsWith("/dev/null")) continue;
    return true;
  }
  return false;
}

// Read-only non-git command names allowed in strict mode.
const READ_ONLY_CMDS = new Set([
  "ls", "find", "grep", "rg", "cat", "head", "tail", "wc", "du", "stat",
  "pwd", "tree", "which", "file", "jq", "sort", "uniq", "comm", "cut",
  "tr", "nl", "strings", "date", "seq", "basename", "realpath", "readlink",
  "diff", "sed", "echo",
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

// git subcommands allowed read-only in strict mode. `branch`, `tag` and `config`
// have flag-sensitive rules; everything else listed is output-only to stdout.
function isAllowedGitCommand(action, nested, tokens) {
  // Output-redirect tokens (e.g. `2>&1`) are fd-duplications, not flags or
  // positional arguments — drop them before the flag-sensitive rules scan.
  const eff = tokens.filter((t) => !t.includes(">"));
  if (action === "worktree") return nested === "list" || nested === "add";
  if (action === "stash") return nested === "list";
  if (action === "branch") {
    // bare `git branch` / `--list` / `--show-current` etc: no mutating flags,
    // no positional args (positional args would create or move a branch).
    for (const t of eff) {
      if (t === "-c" || t === "--copy" || t === "-d" || t === "-D" || t.startsWith("--delete") ||
          t === "-f" || t === "--force" || t === "-m" || t === "-M" || t.startsWith("--move") ||
          t === "-r" || t === "-u" || t === "--unset-upstream" || t.startsWith("--create")) return false;
      if (!t.startsWith("-")) return false; // positional arg → creates/moves
    }
    return true;
  }
  if (action === "tag") {
    // bare `git tag` / `--list`: no mutating flags, no positional args.
    for (const t of eff) {
      if (t === "-a" || t === "-m" || t === "-d" || t === "-f" || t.startsWith("--delete") ||
          t.startsWith("--message") || t.startsWith("--force") || t.startsWith("--create") ||
          t.startsWith("--annotate")) return false;
      if (!t.startsWith("-")) return false; // positional arg → creates
    }
    return true;
  }
  if (action === "config") {
    // only output-reads: --list/--get/--get-all/--get-regexp. No mutating flags.
    const read = ["--list", "--get", "--get-all", "--get-regexp"];
    const mutators = ["--set", "--unset", "--unset-all", "--add", "--replace-all",
      "--rename-section", "--remove-section", "--unset-config", "--edit"];
    for (const t of eff) {
      if (mutators.some((m) => t === m || t.startsWith(m + "="))) return false;
    }
    return eff.some((t) => read.includes(t));
  }
  if (action === "diff") {
    for (const t of eff) {
      if (t === "-o" || t === "-O" || t.startsWith("--output")) return false;
    }
    return true;
  }
  if (action === "fetch") return true; // refs-only; never touches the working tree
  if (action === "merge") {
    // Fast-forward syncs only: `git merge --ff-only <refspec>` into the main
    // checkout — never a merge with mutating flags or extra refspecs.
    for (const t of eff) {
      if (t === "--ff-only" || t === "-q" || t === "--quiet" || t === "--no-edit" ||
          t === "--no-log" || t === "--stat" || t === "--no-stat" || t === "--verbose") continue;
      if (t.startsWith("-")) return false; // unknown flag → fail closed
    }
    const positionals = eff.filter((t) => !t.startsWith("-"));
    return eff.includes("--ff-only") && positionals.length === 1;
  }
  if (action === "status" || action === "log" || action === "show" || action === "rev-parse" ||
      action === "describe" || action === "ls-files" || action === "blame" || action === "grep" ||
      action === "ls-tree" || action === "for-each-ref" || action === "rev-list" ||
      action === "show-ref" || action === "name-rev" || action === "shortlog") return true;
  return false;
}

// Read-only gh subcommands allowed in strict mode. `api` is read-only only for
// GET requests — no method/body/input flags.
function isAllowedGhApi(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === "-X" || t === "--method") {
      const v = tokens[i + 1];
      if (v && !/^GET$/i.test(v)) return false;
      continue;
    }
    if (t.startsWith("--method=") && !/^--method=GET$/i.test(t)) return false;
    if (["-f", "--raw-field", "--field", "-F", "--input", "--body"].includes(t)) return false;
  }
  return true;
}

function isAllowedGhCommand(sub1, sub2, tokens) {
  if (sub1 === "api") return isAllowedGhApi(tokens);
  if (sub1 === "pr" && ["view", "checks", "diff", "status", "list"].includes(sub2)) return true;
  if (sub1 === "issue" && ["list", "view"].includes(sub2)) return true;
  if (sub1 === "auth" && sub2 === "status") return true;
  if (sub1 === "repo" && sub2 === "view") return true;
  if (sub1 === "search") return true;
  if (sub1 === "run" && ["list", "view"].includes(sub2)) return true;
  if (sub1 === "release" && sub2 === "view") return true;
  if (sub1 === "label" && sub2 === "list") return true;
  if (sub1 === "milestone" && ["list", "view"].includes(sub2)) return true;
  if (sub1 === "workflow" && ["list", "view"].includes(sub2)) return true;
  return false;
}

// docker/compose allowlist (strict mode): prod-stack inspection + lifecycle.
const DOCKER_SUB_READ_ONLY = new Set(["ps", "inspect", "images", "top", "logs"]);
const DOCKER_SUB_LIFECYCLE = new Set(["up", "start", "stop", "restart", "down"]);
// Flags that consume the following token as their value (documented docker
// global flags + documented compose value flags). pflag parses both forms
// (`--flag value` and `--flag=value`); `=value` embedded tokens are consumed
// as a single token.
const DOCKER_VALUE_FLAGS = new Set([
  "-f", "--file", "-p", "--project-name", "-c", "--context", "--project-directory",
  "--env-file", "--config", "--host", "--log-level", "--tlscacert", "--tlscert", "--tlskey",
]);

// Tokens after the binary name. Returns whether the invocation is allowed.
// Conservative by construction: unknown subcommands or unknown flag values fall through to blocked.
function isAllowedDockerCommand(tokens) {
  let rest = Array.isArray(tokens) ? tokens.slice() : [];
  if (rest[0] === "compose") rest = rest.slice(1); // `docker compose ...`
  while (rest.length) {
    const t = rest[0];
    if (typeof t !== "string") return false;
    const flag = t.split("=")[0];
    if (DOCKER_VALUE_FLAGS.has(flag)) {
      const embedded = t.includes("=");
      if (!embedded && rest.length < 2) return false; // missing value -> fail closed
      rest = rest.slice(embedded ? 1 : 2); continue;
    }
    if (t.startsWith("-")) { rest = rest.slice(1); continue; } // bare flag
    break;
  }
  const sub = rest[0];
  if (!sub) return false;
  const args = rest.slice(1);
  if (!DOCKER_SUB_READ_ONLY.has(sub) && !DOCKER_SUB_LIFECYCLE.has(sub)) return false;

  // pflag parses `--flag=value` and `--flag value` identically; match on the
  // flag name with any `=value` suffix stripped.
  const hasFlag = (name) => args.some((t) => String(t).split("=")[0] === name);

  if (sub === "logs" && (hasFlag("-f") || hasFlag("--follow"))) return false;
  if (sub === "up") {
    if (hasFlag("--build")) return false;
    // --pull accepts "missing"|"always"|"never"|"build"; only "never" keeps
    // the prod stack pull-free. A missing value is malformed -> blocked.
    const idx = args.findIndex((t) => String(t).split("=")[0] === "--pull");
    if (idx > -1) {
      const tok = String(args[idx]);
      const embedded = tok.includes("=");
      const value = embedded ? tok.slice(tok.indexOf("=") + 1) : args[idx + 1];
      if (value !== "never") return false;
    }
  }
  if (sub === "down" && (hasFlag("-v") || hasFlag("--volumes"))) return false;
  return true;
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
            return blockStrict(
              `${toolName} ${raw}`,
              target,
              `Main checkout is read-only: ${raw} resolves inside the repo root (not a .wt worktree). Create a fresh .wt/<slug> worktree on a new branch (git worktree add .wt/<slug> -b <branch>) and do the change there — never in main.`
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
          return blockStrict(seg.trim(), cwd, STRICT_REASON_BODY);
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
            return blockStrict(what, effective, STRICT_REASON_BODY);
          }
          // Worktree mode: only remote/shared-state git ops are owner-gated; the rest allowed.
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
            const isAllowed = isAllowedGhCommand(sub1, sub2, tokens.slice(1));
            if (isAllowed) continue;
            const what = sub1 && sub2 ? `gh ${sub1} ${sub2}` : "gh";
            return blockStrict(what, effective, STRICT_REASON_BODY);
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

        // docker/compose: strict mode only — prod-stack inspection + lifecycle
        // allowlist. Worktree mode allows any command (git push/gh pr merge
        // excepted), so docker is not gated there.
        if (!isWorktreePath(cwd) && (head === "docker" || head === "docker-compose")) {
          if (isAllowedDockerCommand(tokens.slice(1))) continue;
          return blockStrict("docker", cwd, STRICT_REASON_BODY);
        }

        // Non-git/gh shell command.
        if (!isWorktreePath(cwd)) {
          // Strict mode — read-only allowlist or block/prompt.
          if (isAllowedReadOnlyCommand(head, tokens.slice(1))) continue;
          return blockStrict(head, cwd, STRICT_REASON_BODY);
        }
        // Worktree mode — allow.
      }

      return null;
    } catch {
      return null; // never crash the session — allow on any unexpected error
    }
  });
}
