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
 *   $OMP_KB_CAPTURE_DIR, default ~/kb/thoughts/thoughts/.
 *   The capture file records the source article, the review outcome and the
 *   human's feedback verbatim.
 *
 * The extension never writes to the KB without a human decision in the
 * browser review — the annotate flow is the gate.
 */

import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, join, resolve } from "node:path";

const REQUEST_CHANNEL = "plannotator:request";
const KB_ROOT_DEFAULT = join(homedir(), "kb");

function kbRoot(): string {
  return process.env.OMP_DECK_KB_ROOT || KB_ROOT_DEFAULT;
}

function captureDir(): string {
  return process.env.OMP_KB_CAPTURE_DIR || join(kbRoot(), "thoughts", "thoughts");
}

function isKbFile(p: string): boolean {
  return extname(p).toLowerCase() === ".md" && existsSync(p);
}

function captureFilePath(sourcePath: string): string {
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

function relToKb(sourcePath: string): string {
  const root = kbRoot();
  const resolved = resolve(root, sourcePath);
  if (resolved === root || resolved.startsWith(root + "/")) {
    return resolved.slice(root.length + 1);
  }
  return sourcePath;
}

function writeCapture(sourcePath: string, feedback: string, approved: boolean): string {
  const out = captureFilePath(sourcePath);
  const rel = relToKb(sourcePath);
  const today = new Date().toISOString().slice(0, 10);
  const tag = basename(sourcePath, extname(sourcePath)).replace(/[^a-zA-Z0-9_-]/g, "-").toLowerCase();
  const body = [
    "---",
    "type: capture",
    `created: ${today}`,
    `updated: ${today}`,
    `tags: [capture, src-${tag}]`,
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

function requestAnnotate(pi: ExtensionAPI, filePath: string): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const requestId = `plannotator-kb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const timer = setTimeout(() => {
      rejectPromise(new Error("Timed out waiting for Plannotator to respond."));
    }, 15 * 60 * 1000);

    const request = {
      requestId,
      action: "annotate",
      payload: { filePath, gate: true },
      respond: (response: unknown) => {
        clearTimeout(timer);
        const r = response as {
          status?: string;
          result?: { feedback?: string; approved?: boolean; exit?: boolean };
          error?: string;
        };
        if (r.status !== "handled" || !r.result) {
          rejectPromise(new Error(r.error || `Plannotator returned status: ${r.status ?? "unknown"}`));
          return;
        }
        const feedback = r.result.feedback ?? "";
        const approved = r.result.approved !== false; // treat explicit false as rejection
        try {
          resolvePromise(writeCapture(filePath, feedback, approved));
        } catch (err) {
          rejectPromise(err instanceof Error ? err : new Error(String(err)));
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
      const resolved = resolve(kbRoot(), arg);
      if (!isKbFile(resolved)) {
        ctx.ui.notify(`KB file not found: ${resolved}`, "error");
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
