// Project-level: branch guard — editing happens only on a branch other than 'main'.
//
// The only gate: the git branch of the containing checkout. Worktree location
// is irrelevant — a .wt/<slug> worktree is NOT required.
//   - File-mutation tools (edit/write/ast_edit): the target's containing
//     repo checkout must be on a branch other than 'main'. Outside any repo →
//     allowed.
//   - Shell-like tools (bash/sh/shell/exec/eval): file-writing redirects on
//     'main' (a shell-side edit) are blocked; everything else is allowed.
//
// Remote/shared-state ops stay owner-gated on ANY branch — `git push` and
// `gh pr merge` (owner prompt, fail closed otherwise). `gh pr create` is
// allowed with a note.
//
// Never crashes the session: the handler is wrapped in try/catch, and any
// uncertainty about the tool shape, CWD or the target path returns null
// (no opinion — allow). Determined main-branch edits are blocked (fail closed,
// never an owner prompt); shared-state ops are owner-gated.
import { execSync } from "node:child_process";

const SHELL_LIKE = new Set(["bash", "sh", "shell", "exec", "eval"]);
const EDIT_TOOLS = new Set(["edit", "write", "ast_edit"]);
// Remote/shared-state git actions that stay owner-gated even on a non-main branch.
const GIT_BLOCKED = new Set(["push"]);
const BRANCH_BLOCK_REASON =
  "editing on branch 'main' is not allowed — switch to a branch other than 'main' first (git switch -c <branch>). The guard gates on the branch only; worktree location is irrelevant.";
const SHARED_STATE_REASON =
  "This change is not allowed without the owner's explicit go-ahead — remote/shared-state ops (git push, gh pr merge) never auto-merge.";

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

// Absolute directory holding a path (file or dir). Both separators handled.
function dirnameOf(p) {
  const s = String(p || "");
  const i = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
  return i === -1 ? "." : s.slice(0, i);
}

// Repo root containing an absolute directory, via git. Null when the dir is not
// in a repo or git is unavailable — outside any repo is not a repo concern.
function repoRootAt(dir) {
  if (!dir) return null;
  try {
    const out = execSync("git rev-parse --show-toplevel", {
      cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000,
    });
    const top = String(out).trim();
    return top || null;
  } catch { return null; }
}

// Current branch of the checkout at `dir` (null when detached/unknown —
// unknown → allow). Memoized per-handler-invocation via `memo`.
function branchAt(dir, memo) {
  if (!dir) return null;
  const key = String(dir);
  if (memo && memo.has(key)) return memo.get(key);
  let branch = null;
  try {
    const out = execSync("git branch --show-current", {
      cwd: key, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000,
    });
    branch = String(out).trim() || null;
  } catch { branch = null; }
  if (memo) memo.set(key, branch);
  return branch;
}

// Walk a git invocation's tokens (after the command name). Returns the
// action (e.g. `status`) and the optional -C <dir> override.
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
  return { action, overrideDir };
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

// Block (or prompt when a UI is available) a determined destructive op.
// Fails closed: if the prompt is unavailable or fails, the op is blocked.
async function gateDestructive(ctx, what, target, command, extraReason) {
  const reason = `${what} blocked (CWD: ${target}). ${extraReason || SHARED_STATE_REASON}`;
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

// Main-branch block: blocked outright with a branch-switch directive —
// never an owner prompt (editing on main is not allowed).
function blockStrict(what, target, extraReason) {
  const reason = `${what} blocked (CWD: ${target}). ${extraReason || BRANCH_BLOCK_REASON}`;
  return { block: true, reason };
}

// Output redirects that WRITE A FILE → block on the main branch. Allowed:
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
        const memo = new Map();
        for (const raw of editTargets(event.input)) {
          const target = resolvePath(sessionCwd, raw);
          if (!target) return null; // unresolvable — allow
          // Containing repo of the target. Outside any repo → not a repo
          // concern — allow.
          const top = repoRootAt(target) || repoRootAt(dirnameOf(target));
          if (!top) continue;
          // THE gate: editing on branch 'main' is not allowed.
          if (branchAt(top, memo) === "main") {
            return blockStrict(
              `${toolName} ${raw}`,
              target,
              BRANCH_BLOCK_REASON
            );
          }
          // Editing on a non-main branch (or unknown branch) — allow.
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
      const memo = new Map();
      for (const seg of splitSegments(command)) {
        const tokens = tokenize(seg);
        if (!tokens.length) continue;

        const head = basename(tokens[0]);
        if (head === "cd" || head === "pushd" || head === "popd") {
          const target = tokens[1];
          cwd = target ? resolvePath(cwd, target) : null; // unresolvable → unknown → allow below
          continue;
        }

        // Effective CWD for this segment — a git -C override wins over the
        // session/tracked cwd.
        let effective = cwd;
        let gitAction = null;
        if (head === "git") {
          const { action, overrideDir } = parseGitInvocation(tokens.slice(1));
          gitAction = action;
          if (overrideDir != null) effective = resolvePath(cwd, overrideDir);
        }
        if (effective == null) return null; // cannot determine effective CWD — allow

        // MY gate: the branch of the effective CWD.
        const branch = branchAt(effective, memo);

        if (branch === "main") {
          // Main branch — no shell-driven file writes (redirection = editing).
          // Read-only shells are NOT gated on purpose: the one requirement is
          // that editing happens off main.
          if (hasOutputRedirect(seg)) {
            return blockStrict(seg.trim(), effective, BRANCH_BLOCK_REASON);
          }
        }

        // Non-gated shell paths: only remote/shared-state ops are owner-gated
        // (regardless of branch).
        if (head === "git") {
          if (gitAction && GIT_BLOCKED.has(gitAction)) {
            return await gateDestructive(ctx, `git ${gitAction}`, effective, command);
          }
          continue;
        }
        if (head === "gh") {
          const { sub1, sub2 } = parseGhInvocation(tokens.slice(1));
          // gh pr merge always owner-gated; gh pr create allowed with note.
          if (sub1 === "pr" && sub2 === "merge") {
            return await gateDestructive(
              ctx,
              "gh pr merge",
              effective || "(unknown)",
              command,
              "gh pr merge is not allowed outside an explicit owner authorization. " + SHARED_STATE_REASON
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
        // Non-git/gh command — allow (outside a main-branch redirect).
      }

      return null;
    } catch {
      return null; // never crash the session — allow on any unexpected error
    }
  });
}
