/**
 * plannotator-kb
 *
 * Surfaces the ~/kb knowledge base as a reviewable/capturable surface via
 * Plannotator's documented shared event API (the "plannotator:request"
 * channel). omp-deck keeps owning the KB graph UI; this extension adds an
 * annotation/capture flow on top.
 *
 * Usage (slash command):
 *   /kb-review <path>   Open a KB article in Plannotator for annotation.
 *                       On the human's decision, the feedback is written
 *                       into the capture dir as a new markdown article.
 *
 * Capture target:
 *   $OMP_KB_CAPTURE_DIR, default <kb>/captures/ (NON-ephemeral, inside the KB root).
 *   The capture file records the source article, the review outcome and the
 *   human's feedback verbatim.
 *
 * ABI note: the plannotator:request ABI is documented only in Plannotator's
 * own installed README / plannotator-events.ts, NOT in this repo. This
 * extension does NOT claim the ABI is verified end-to-end in this repo.
 *
 * The extension never writes to the KB without a human decision in the
 * browser review — the annotate flow is the gate.
 */

import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, join, relative, resolve, sep } from "node:path";

const REQUEST_CHANNEL = "plannotator:request";

export function kbRoot(): string {
  const fromEnv = process.env.OMP_DECK_KB_ROOT;
  if (fromEnv && fromEnv.trim().length > 0) return resolve(fromEnv.trim());
  return join(homedir(), "kb");
}

export function captureDir(): string {
  const fromEnv = process.env.OMP_KB_CAPTURE_DIR;
  if (fromEnv && fromEnv.trim().length > 0) {
    const resolved = resolve(fromEnv.trim());
    const root = kbRoot();
    if (resolved !== root && !resolved.startsWith(root + "/")) {
      throw new Error(`OMP_KB_CAPTURE_DIR is outside the KB root: ${resolved} (root: ${root})`);
    }
    return resolved;
  }
  // Non-ephemeral default, inside the KB root (not the ephemeral thoughts tree).
  return join(kbRoot(), "captures");
}

/** Absolute-path containment check: resolved is inside the root (or is the root). */
export function isWithinRoot(resolved: string, root: string): boolean {
  return resolved === root || resolved.startsWith(root + "/");
}

export function isKbFile(p: string): boolean {
  try {
    return extname(p).toLowerCase() === ".md" && statSync(p).isFile();
  } catch {
    return false;
  }
}

export function captureFilePath(sourcePath: string): string {
  const dir = captureDir();
  mkdirSync(dir, { recursive: true });
  const stem = basename(sourcePath, extname(sourcePath))
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .slice(0, 80) || "capture";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  let candidate = join(dir, `${stamp}-${stem}-capture.md`);
  let n = 1;
  while (existsSync(candidate)) {
    candidate = join(dir, `${stamp}-${stem}-capture-${n}.md`);
    n++;
  }
  return candidate;
}

/** Path relative to the KB root, always forward-slash (portable in frontmatter/links). */
export function relToKb(sourcePath: string): string {
  const root = kbRoot();
  const resolved = resolve(root, sourcePath);
  if (resolved === root) return ".";
  const rel = relative(root, resolved);
  if (rel && !rel.startsWith("..")) {
    return rel.split(sep).join("/");
  }
  throw new Error(`Source path outside KB root: ${sourcePath}`);
}

export function writeCapture(sourcePath: string, feedback: string, approved: boolean): string {
  const out = captureFilePath(sourcePath);
  const rel = relToKb(sourcePath);
  const today = new Date().toISOString().slice(0, 10);
  const tag = basename(sourcePath, extname(sourcePath)).replace(/[^a-zA-Z0-9_-]/g, "-").toLowerCase();
  const body = [
    "---",
    "type: knowledge",
    `created: ${today}`,
    `updated: ${today}`,
    `tags: [capture, src-${tag}]`,
    `captured-from: [[${rel}]]`,
    "---",
    "",
    `# Capture from [[${rel}]]`,
    "",
    `Source: [[${rel}]]`,
    `Review outcome: ${approved ? "approved" : "rejected"}`,
    "",
    "## Feedback",
    "",
    feedback.trim() || "_(no feedback provided)_",
    "",
  ].join("\n");
  writeFileSync(out, body, "utf8");
  return out;
}

export interface AnnotateResult {
  feedback: string;
  approved: boolean;
}

/**
 * Runtime guard for the plannotator:request annotate response.
 * Fails closed: anything that isn't { status: "handled", result: { feedback: string, approved: boolean } }
 * is rejected. Missing `approved` is treated as failure, never as approved.
 */
export function parseAnnotateResponse(response: unknown): AnnotateResult {
  const r = response as {
    status?: string;
    result?: unknown;
    error?: string;
  } | null;
  if (!r || r.status !== "handled") {
    throw new Error(r?.error || `Plannotator returned status: ${r?.status ?? "unknown"}`);
  }
  const result = r.result;
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new Error("Plannotator annotate response: missing or invalid `result` object");
  }
  const res = result as Record<string, unknown>;
  if (typeof res.feedback !== "string") {
    throw new Error("Plannotator annotate response: `result.feedback` must be a string");
  }
  // Approved must be an explicit boolean. Absent or non-boolean => fail closed.
  if (res.approved !== true && res.approved !== false) {
    throw new Error("Plannotator annotate response: `result.approved` must be a boolean");
  }
  return { feedback: res.feedback, approved: res.approved };
}

function requestAnnotate(pi: ExtensionAPI, filePath: string): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const requestId = `plannotator-kb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // Single settle path per invocation: clears the timer and ignores late responds.
    const finish = (err?: Error, out?: string) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      if (err) rejectPromise(err);
      else resolvePromise(out as string);
    };

    timer = setTimeout(() => {
      finish(new Error("Timed out waiting for Plannotator to respond."));
    }, 15 * 60 * 1000);
    // Don't keep the process alive solely for a pending review.
    (timer as { unref?: () => void }).unref?.();

    const request = {
      requestId,
      action: "annotate",
      payload: { filePath, gate: true },
      respond: (response: unknown) => {
        try {
          const parsed = parseAnnotateResponse(response);
          const out = writeCapture(filePath, parsed.feedback, parsed.approved);
          finish(undefined, out);
        } catch (err) {
          finish(err instanceof Error ? err : new Error(String(err)));
        }
      },
    };

    pi.events.emit(REQUEST_CHANNEL, request);
  });
}

export interface KbSearchResult {
  path: string;
  title: string;
  dir: string;
  score: number;
  matchKind: string;
  snippet: string;
}

export interface KbSearchResponse {
  query: string;
  results: KbSearchResult[];
  totalMatches: number;
  truncated: boolean;
}

export interface KbTreeEntry {
  name: string;
  path: string;
  kind: "file" | "dir";
  size?: number;
  mtime?: string;
  mdCount?: number;
  symlink?: boolean;
}

export interface KbTreeResponse {
  path: string;
  dirs: KbTreeEntry[];
  files: KbTreeEntry[];
}

/**
 * Resolve the deck's local API base URL. Env wins; otherwise the default
 * loopback port. We do not guess the host — cross-machine access is not intended.
 */
export function deckApiBase(): string {
  const fromEnv = process.env.OMP_DECK_API_BASE?.trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, "");
  const port = (process.env.OMP_DECK_PORT ?? "8788").trim() || "8788";
  return `http://127.0.0.1:${port}/api`;
}

/** Auth header value the deck's edge gate accepts for internal agent callers. */
export function agentAuthHeader(): Record<string, string> {
  const token = process.env.OMP_DECK_AGENT_TOKEN?.trim();
  if (token) return { "X-Agent-Internal-Auth": token };
  return {};
}

/** Fetch JSON from the deck's API. Throws with a human-readable error. */
async function fetchDeckJson<T>(path: string, timeoutMs = 15_000): Promise<T> {
  const url = `${deckApiBase()}${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { "Accept": "application/json", ...agentAuthHeader() },
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = (await res.text().catch(() => "")).slice(0, 400);
      throw new Error(`HTTP ${res.status} from ${path}${text ? `: ${text}` : ""}`);
    }
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`Timed out after ${timeoutMs}ms calling ${path}`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Query the deck's KB index (KbService.search — single source of truth). */
export async function kbSearch(query: string, limit = 10): Promise<KbSearchResponse> {
  const q = query.trim();
  if (!q) throw new Error("kb-search requires a query");
  const lim = Number.isFinite(limit) ? Math.max(1, Math.min(Math.floor(limit), 100)) : 10;
  const body = await fetchDeckJson<KbSearchResponse>(`/kb/search?q=${encodeURIComponent(q)}&limit=${lim}`);
  if (!body || !Array.isArray(body.results)) throw new Error("kb/search: unexpected response shape");
  return body;
}

/** List a KB directory via the deck's tree route. */
export async function kbList(subpath = ""): Promise<KbTreeResponse> {
  const rel = subpath.trim().replace(/^\/+|\/+$/g, "");
  const body = await fetchDeckJson<KbTreeResponse>(`/kb/tree?path=${encodeURIComponent(rel)}`);
  if (!body || !Array.isArray(body.dirs) || !Array.isArray(body.files)) {
    throw new Error("kb/tree: unexpected response shape");
  }
  return body;
}

/** Format a kb-search result list into a compact markdown block for chat. */
export function formatSearchResults(body: KbSearchResponse): string {
  if (body.results.length === 0) {
    return `**KB search:** "${body.query}" — no matches.`;
  }
  const lines = body.results.map((r, i) => {
    const snippet = r.snippet ? `\n   _${r.snippet.replace(/\s+/g, " ").trim()}_` : "";
    return `${i + 1}. **${r.title}** (\`${r.path}\`) — score ${r.score}, ${r.matchKind}${snippet}`;
  });
  const truncated = body.truncated ? ` (truncated to ${body.results.length} of ${body.totalMatches})` : "";
  return `**KB search:** "${body.query}" — ${body.totalMatches} match(es)${truncated}\n\n${lines.join("\n")}`;
}

/** Format a kb-tree listing into a compact markdown block for chat. */
export function formatTreeList(body: KbTreeResponse): string {
  const rel = body.path || "(root)";
  const lines = [`**KB tree:** \`${rel}\``];
  for (const d of body.dirs) {
    lines.push(`- 📁 ${d.name}/${d.mdCount != null ? ` (${d.mdCount} md)` : ""}`);
  }
  for (const f of body.files) {
    const size = f.size != null ? ` (${f.size} B)` : "";
    lines.push(`- 📄 ${f.name}${size}`);
  }
  if (body.dirs.length === 0 && body.files.length === 0) lines.push("  _(empty)_");
  return lines.join("\n");
}

export default function plannotatorKb(pi: ExtensionAPI): void {
  pi.registerCommand("kb-review", {
    description: "Open a KB article in Plannotator for review/annotation; capture the feedback into the KB on decision.",
    handler: async (args, ctx) => {
      const arg = args.trim();
      if (!arg) {
        ctx.ui.notify("Usage: /kb-review <path-to-kb-file>", "warning");
        return;
      }
      const root = kbRoot();
      const resolved = resolve(root, arg);
      if (!isWithinRoot(resolved, root)) {
        ctx.ui.notify(`Path is outside the KB root: ${resolved}`, "error");
        return;
      }
      if (!isKbFile(resolved)) {
        ctx.ui.notify(`KB file not found (a .md file): ${resolved}`, "error");
        return;
      }
      try {
        const out = await requestAnnotate(pi, resolved);
        ctx.ui.notify(`Captured feedback → ${out}`, "info");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        ctx.ui.notify(`kb-review: ${msg}`, "warning");
      }
    },
  });

  pi.registerCommand("kb-search", {
    description: "Search the ~/kb knowledge base (stem/title/tag/body) and show results in chat.",
    handler: async (args, ctx) => {
      const parts = args.trim().split(/\s+/).filter(Boolean);
      if (parts.length === 0) {
        ctx.ui.notify("Usage: /kb-search <query> [limit]", "warning");
        return;
      }
      let limit = 10;
      const maybeLimit = parts[parts.length - 1];
      if (/^\d+$/.test(maybeLimit) && parts.length > 1) {
        limit = parseInt(maybeLimit, 10);
        parts.pop();
      }
      const query = parts.join(" ");
      try {
        const body = await kbSearch(query, limit);
        const text = formatSearchResults(body);
        pi.sendMessage({ customType: "kb-search", content: text, display: true });
      } catch (err) {
        ctx.ui.notify(`kb-search: ${err instanceof Error ? err.message : String(err)}`, "warning");
      }
    },
  });

  pi.registerCommand("kb-list", {
    description: "List a ~/kb directory (root by default) showing dirs and files.",
    handler: async (args, ctx) => {
      const rel = args.trim().replace(/^\/+|\/+$/g, "");
      try {
        const body = await kbList(rel);
        pi.sendMessage({ customType: "kb-list", content: formatTreeList(body), display: true });
      } catch (err) {
        ctx.ui.notify(`kb-list: ${err instanceof Error ? err.message : String(err)}`, "warning");
      }
    },
  });
}
