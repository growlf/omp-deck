/**
 * Roadmap service — read-only window onto the repo-root ROADMAP.md.
 *
 * The roadmap is a single markdown file the cockpit renders as a page
 * (never edits). It is resolved from:
 *   1. OMP_DECK_ROADMAP_PATH (absolute or cwd-relative) — prod override
 *      pointing at the read-only repo mount, e.g.
 *      /home/bun/Projects/omp-deck/ROADMAP.md
 *   2. <cwd>/ROADMAP.md — dev default (repo root)
 *
 * Missing file is not an error — it returns `{ exists: false }` so the view
 * can render an empty state instead of a 500. The file is re-read on every
 * request (a single markdown file), so no fs watcher is needed.
 */

import { readFile, stat } from "node:fs/promises";
import * as path from "node:path";

import type { RoadmapResponse } from "@omp-deck/protocol";

export function resolveRoadmapPath(): string {
	const fromEnv = process.env.OMP_DECK_ROADMAP_PATH?.trim();
	if (fromEnv) return path.resolve(fromEnv);
	return path.resolve(process.cwd(), "ROADMAP.md");
}

export class RoadmapService {
	readonly absolutePath: string;

	constructor({ absolutePath }: { absolutePath: string }) {
		this.absolutePath = absolutePath;
	}

	async read(): Promise<RoadmapResponse> {
		let raw: string;
		try {
			raw = await readFile(this.absolutePath, "utf8");
		} catch {
			return {
				absolutePath: this.absolutePath,
				exists: false,
				title: "Roadmap",
				body: "",
				rawContent: "",
			};
		}

		let mtime: string | undefined;
		try {
			const s = await stat(this.absolutePath);
			mtime = s.mtime.toISOString();
		} catch {
			// stat failure is non-fatal — mtime is a display convenience
		}

		const body = stripFrontmatterBlock(raw);
		const title = pickTitle(body);

		return {
			absolutePath: this.absolutePath,
			exists: true,
			title,
			body,
			rawContent: raw,
			...(mtime ? { mtime } : {}),
		};
	}

	/** No cache — the file is re-read per request. Kept for parity with the watcher-driven services. */
	invalidate(): void {}
}

/** Tolerate CRLF by stripping a leading `---` block, leaving the body untouched otherwise. */
function stripFrontmatterBlock(raw: string): string {
	if (!raw.startsWith("---")) return raw;
	let openerEnd = 3;
	if (raw[3] === "\r") openerEnd = 4;
	if (raw[openerEnd] === "\n") openerEnd += 1;
	else return raw;
	const closeLF = raw.indexOf("\n---", openerEnd);
	if (closeLF < 0) return raw;
	let cursor = closeLF + 4;
	if (raw[cursor] === "\r") cursor += 1;
	if (raw[cursor] === "\n") cursor += 1;
	return raw.slice(cursor);
}

function pickTitle(body: string): string {
	const match = body.match(/^#\s+(.+)$/m);
	const title = match && match[1] ? match[1].trim() : "";
	return title || "Roadmap";
}
