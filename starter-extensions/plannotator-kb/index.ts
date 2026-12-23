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
}
