/**
 * MemoryService — deck-managed flat-markdown store for cross-session
 * continuity (facts, sessions, preferences).
 *
 * Deliberately separate from the KB: the KB is a curated knowledge tree
 * (wiki-lint, graph, promote), while memory is a living continuity artifact
 * (append-mostly, no graph). Two roots, two purposes; the engine never
 * decides what is "the" memory — the user does, via `OMP_DECK_MEMORY_ROOT`.
 *
 * Layout (flat, one level deep):
 *   <root>/facts/<slug>.md        reusable knowledge
 *   <root>/sessions/<slug>.md     session notes (append-only)
 *   <root>/preferences/<slug>.md  user preferences / config
 *   <root>/index.md               hub (rebuilt on every save)
 *
 * Callers: routes-memory.ts (REST). Registered under /api/memory.
 */
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { resolveKbRoot } from "./kb-service.ts";
import type {
	MemoryEntryKind,
	MemoryFileResponse,
	MemoryFrontmatter,
	MemoryListEntry,
	MemoryPromoteRequest,
	MemoryPromoteResponse,
	MemorySaveResult,
	MemorySearchResponse,
	MemorySearchResult,
	MemoryStatusResponse,
	MemoryTreeResponse,
} from "@omp-deck/protocol";
import { logger } from "./log.ts";

const log = logger("memory");

const INDEX_NAME = "index.md";
const SUBDIRS: Record<string, MemoryEntryKind> = {
	facts: "fact",
	sessions: "session",
	preferences: "preference",
};

export function resolveMemoryRoot(): string {
	const explicit = process.env.OMP_DECK_MEMORY_ROOT?.trim();
	if (explicit) return path.resolve(explicit);
	const dataDir = process.env.OMP_DECK_DATA_DIR?.trim();
	if (dataDir) return path.join(dataDir, "memory");
	return path.join(process.cwd(), "data", "memory");
}

export interface MemoryServiceOptions {
	/** Absolute root override; defaults to resolveMemoryRoot(). */
	root?: string;
}

const MAX_SNIPPET = 240;

interface IndexEntry {
	kind: MemoryEntryKind;
	path: string;
	title: string;
	tags: string[];
}

function normalizeRel(rel: string): string | undefined {
	if (!rel || typeof rel !== "string") return undefined;
	const trimmed = rel.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\//, "");
	const clean = path.posix.normalize(trimmed);
	if (clean === ".") return "";
	if (clean.startsWith("../") || clean === ".." || path.posix.isAbsolute(clean)) return undefined;
	return clean;
}

function parseFrontmatter(raw: string): {
	frontmatter?: MemoryFrontmatter;
	body: string;
	err?: string;
} {
	const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/);
	if (!m) return { body: raw };
	const body = raw.slice(m[0].length);
	const yaml = m[1];
	if (!yaml) return { body };
	try {
		const parsed = parseYaml(yaml) as MemoryFrontmatter | null;
		if (parsed && typeof parsed === "object") return { frontmatter: parsed, body };
		return { body, err: "frontmatter is not an object" };
	} catch (e) {
		return { body, err: e instanceof Error ? e.message : String(e) };
	}
}

function today(): string {
	return new Date().toISOString().slice(0, 10);
}

function kindFor(rel: string): MemoryEntryKind | undefined {
	if (rel === INDEX_NAME) return "hub";
	const parts = rel.split("/");
	if (parts.length !== 2) return undefined;
	const sub = parts[0];
	if (!sub) return undefined;
	return SUBDIRS[sub] ?? undefined;
}

function titleFor(raw: string, rel: string): string {
	const { frontmatter, body } = parseFrontmatter(raw);
	if (frontmatter?.name && typeof frontmatter.name === "string" && frontmatter.name.trim()) {
		return frontmatter.name.trim();
	}
	const firstLine = body.split(/\r?\n/).find((l) => l.trim());
	if (firstLine) {
		const stripped = firstLine.replace(/^#{1,6}\s*/, "").trim();
		if (stripped) return stripped.slice(0, 120);
	}
	return path.posix.basename(rel, ".md");
}

function snippetFor(raw: string, match: string): string {
	const { body } = parseFrontmatter(raw);
	const idx = body.toLowerCase().indexOf(match.toLowerCase());
	if (idx < 0) return "";
	const start = Math.max(0, idx - 80);
	const end = Math.min(body.length, idx + 160);
	return body.slice(start, end).replace(/\s+/g, " ").trim().slice(0, MAX_SNIPPET);
}

export class MemoryService {
	readonly root: string;

	constructor(opts: MemoryServiceOptions = {}) {
		this.root = path.resolve(opts.root ?? resolveMemoryRoot());
	}

	/** No-op: memory re-reads from disk on every call, so there is nothing to invalidate. */
	invalidate(): void {}

	private subfolderAbs(rel: string): string {
		return path.resolve(this.root, rel);
	}

	private async ensureDirs(): Promise<void> {
		await mkdir(this.root, { recursive: true });
		for (const sub of Object.keys(SUBDIRS)) await mkdir(path.join(this.root, sub), { recursive: true });
	}

	/** Create the root + subfolders + hub index. Returns status. */
	async initialize(): Promise<MemoryStatusResponse> {
		try {
			await this.ensureDirs();
			await this.rebuildIndex();
			return await this.getStatus();
		} catch (e) {
			log.warn("initialize failed", e);
			return { root: this.root, exists: false, fileCount: 0 };
		}
	}

	async getStatus(): Promise<MemoryStatusResponse> {
		const exists = existsSync(this.root);
		if (!exists) return { root: this.root, exists: false, fileCount: 0 };
		const entries = await this.listEntries();
		const indexPath = path.join(this.root, INDEX_NAME);
		let index: string | undefined;
		try {
			index = await readFile(indexPath, "utf8");
		} catch {
			index = undefined;
		}
		return {
			root: this.root,
			exists: true,
			fileCount: entries.length,
			index,
		};
	}

	/** List all entries across subfolders (excluding the hub index.md). */
	private async listEntries(): Promise<Array<{ kind: MemoryEntryKind; path: string; title: string; tags: string[] }>> {
		const out: Array<{ kind: MemoryEntryKind; path: string; title: string; tags: string[] }> = [];
		for (const [sub, kind] of Object.entries(SUBDIRS)) {
			const dir = path.join(this.root, sub);
			if (!existsSync(dir)) continue;
			const files = await readdir(dir);
			for (const f of files) {
				if (!f.endsWith(".md")) continue;
				const rel = `${sub}/${f}`;
				try {
					const raw = await readFile(path.join(dir, f), "utf8");
					const { frontmatter } = parseFrontmatter(raw);
					const tags = Array.isArray(frontmatter?.tags) ? frontmatter.tags.filter((t): t is string => typeof t === "string") : [];
					out.push({ kind, path: rel, title: titleFor(raw, rel), tags });
				} catch {
					log.warn("skip unreadable entry", rel);
				}
			}
		}
		return out.sort((a, b) => a.path.localeCompare(b.path));
	}

	/** Rebuild the hub index.md from current entries. */
	async rebuildIndex(): Promise<void> {
		await mkdir(this.root, { recursive: true });
		const entries = await this.listEntries();
		const byKind: Record<MemoryEntryKind, IndexEntry[]> = { fact: [], session: [], preference: [], hub: [] };
		for (const e of entries) byKind[e.kind].push(e);
		const heading = (kind: MemoryEntryKind, label: string) =>
			byKind[kind].length ? `\n## ${label}\n` : "";
		const lines = [
			"# Memory",
			"",
			`Index of the memory store at \`${this.root}\`. Rebuilt on save; do not edit by hand.`,
			"",
			...(heading("fact", "Facts") ? [`## Facts`] : []),
			...(byKind.fact.length ? byKind.fact.map((e) => `- [${e.title}](${e.path})${e.tags.length ? " — " + e.tags.join(", ") : ""}`) : []),
			...(heading("session", "Sessions") ? [`## Sessions`] : []),
			...(byKind.session.length ? byKind.session.map((e) => `- [${e.title}](${e.path})${e.tags.length ? " — " + e.tags.join(", ") : ""}`) : []),
			...(heading("preference", "Preferences") ? [`## Preferences`] : []),
			...(byKind.preference.length ? byKind.preference.map((e) => `- [${e.title}](${e.path})${e.tags.length ? " — " + e.tags.join(", ") : ""}`) : []),
			"",
		];
		const out = lines.join("\n").replace(/\n{3,}/g, "\n\n");
		const tmp = path.join(this.root, `.index.${process.pid}.tmp`);
		await writeFile(tmp, out, "utf8");
		await rename(tmp, path.join(this.root, INDEX_NAME));
	}

	async getTree(relPath?: string): Promise<MemoryTreeResponse> {
		const target = normalizeRel(relPath ?? "");
		if (target === undefined) return { path: relPath ?? "", dirs: [], files: [] };
		if (target === "") {
			const entries = await this.listEntries();
			const dirs: MemoryListEntry[] = Object.keys(SUBDIRS)
				.map((sub) => {
					const kind = SUBDIRS[sub];
					const count = entries.filter((e) => e.path.startsWith(`${sub}/`)).length;
					return { path: sub, title: sub, kind, ...(count ? { size: count } : {}) } as MemoryListEntry;
				})
				.sort((a, b) => a.path.localeCompare(b.path));
			const files: MemoryListEntry[] = [];
			const indexPath = path.join(this.root, INDEX_NAME);
			if (existsSync(indexPath)) {
				const st = await stat(indexPath);
				files.push({ path: INDEX_NAME, title: "index.md", kind: "hub", size: st.size, mtime: st.mtime.toISOString() });
			}
			return { path: "", dirs, files };
		}
		// Subfolder listing (flat, one level).
		if (!(target in SUBDIRS)) {
			return { path: target, dirs: [], files: [] };
		}
		const kind = SUBDIRS[target];
		const entries = await this.listEntries();
		const files = entries
			.filter((e) => e.path.startsWith(`${target}/`))
			.map((e) => {
				const full = path.join(this.root, e.path);
				return { path: e.path, title: e.title, kind, size: 0, mtime: undefined as string | undefined } as MemoryListEntry;
			});
		// Fill size/mtime honestly.
		for (const f of files) {
			try {
				const st = await stat(path.join(this.root, f.path));
				f.size = st.size;
				f.mtime = st.mtime.toISOString();
			} catch { /* keep */ }
		}
		return { path: target, dirs: [], files };
	}

	async getFile(relPath: string): Promise<MemoryFileResponse | undefined> {
		const rel = normalizeRel(relPath);
		if (!rel) return undefined;
		const kind = kindFor(rel);
		if (!kind) return undefined;
		const abs = path.join(this.root, rel);
		try {
			const raw = await readFile(abs, "utf8");
			const st = await stat(abs).catch(() => undefined);
			const { frontmatter, body, err } = parseFrontmatter(raw);
			return {
				path: rel,
				absolutePath: abs,
				frontmatter,
				frontmatterError: err,
				body,
				rawContent: raw,
				kind,
				size: st?.size ?? raw.length,
				mtime: st?.mtime.toISOString(),
			};
		} catch {
			return undefined;
		}
	}

	/**
	 * Create or update a memory file. Creates the index on every write.
	 * mode "create": refuses if the file exists. mode "update": refuses if missing.
	 */
	async saveFile(relPath: string, content: string, mode: "create" | "update"): Promise<MemorySaveResult> {
		if (typeof content !== "string" || content.length === 0) return { ok: false, reason: "unknown", detail: "empty content" };
		const rel = normalizeRel(relPath);
		if (!rel) return { ok: false, reason: "invalid-path", detail: "path must be a relative .md path under the memory root (e.g. facts/dark-mode.md)" };
		if (!rel.endsWith(".md")) return { ok: false, reason: "invalid-path", detail: "path must end with .md" };
		const kind = kindFor(rel);
		if (!kind) return { ok: false, reason: "invalid-path", detail: "path must be index.md or one of facts/sessions/preferences/<slug>.md" };
		if (kind === "hub" && mode === "create") return { ok: false, reason: "invalid-path", detail: "index.md is generated, not user-written" };
		// Validate frontmatter if present.
		const { err } = parseFrontmatter(content);
		if (err) return { ok: false, reason: "invalid-frontmatter", detail: `frontmatter failed to parse: ${err}` };
		const abs = path.join(this.root, rel);
		const exists = existsSync(abs);
		if (mode === "create" && exists) return { ok: false, reason: "conflict", detail: `${rel} already exists — use update mode` };
		if (mode === "update" && !exists) return { ok: false, reason: "not-found", detail: `${rel} does not exist` };
		try {
			await mkdir(path.dirname(abs), { recursive: true });
			const tmp = path.join(path.dirname(abs), `.tmp-${process.pid}-${Date.now()}`);
			await writeFile(tmp, content, "utf8");
			await rename(tmp, abs);
			await this.rebuildIndex().catch((e) => log.warn("index rebuild failed", e));
			return { ok: true, path: rel, kind, created: mode === "create" };
		} catch (e) {
			return { ok: false, reason: "unknown", detail: e instanceof Error ? e.message : String(e) };
		}
	}

	async search(query: string, limit = 20): Promise<MemorySearchResponse> {
		const q = query.trim().toLowerCase();
		if (!q) return { query, results: [], totalMatches: 0, truncated: false };
		const entries = await this.listEntries();
		const results: MemorySearchResult[] = [];
		for (const e of entries) {
			const abs = path.join(this.root, e.path);
			const raw = await readFile(abs, "utf8").catch(() => "");
			if (!raw) continue;
			const { frontmatter, body } = parseFrontmatter(raw);
			const title = frontmatter?.name?.trim() || titleFor(raw, e.path);
			let best: { score: number; matchKind: MemorySearchResult["matchKind"] } | undefined;
			if (title.toLowerCase().includes(q)) best = { score: 10, matchKind: "title" };
			const tagHit = e.tags.find((t) => t.toLowerCase().includes(q));
			if (tagHit && (!best || best.score < 5)) best = { score: 5, matchKind: "tag" };
			if (body.toLowerCase().includes(q) && (!best || best.score < 1.5)) best = { score: 1.5, matchKind: "body" };
			if (!best) continue;
			const snippet = snippetFor(raw, q);
			results.push({ path: e.path, title, kind: e.kind, score: best.score, matchKind: best.matchKind, snippet });
		}
		results.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
		const total = results.length;
		const sliced = results.slice(0, limit);
		return { query, results: sliced, totalMatches: total, truncated: total > sliced.length };
	}

	/**
	 * Promote a fact from memory/ into the KB (default subfolder "memory").
	 * The fact stays in memory; the promoted stub is a copy for the curated wiki.
	 */
	async promote(rel: string, dest = "memory", slug?: string): Promise<MemoryPromoteResponse> {
		const cleanRel = normalizeRel(rel);
		if (!cleanRel) {
			return { ok: false, reason: "invalid-path", detail: "path must be a relative .md path under the memory root" };
		}
		if (!cleanRel.endsWith(".md")) {
			return { ok: false, reason: "invalid-path", detail: "path must end with .md" };
		}
		const kind = kindFor(cleanRel);
		if (!kind) {
			return { ok: false, reason: "not-a-memory", detail: "path must be index.md or one of facts/sessions/preferences/<slug>.md" };
		}
		if (kind !== "fact") {
			return { ok: false, reason: "not-a-fact", detail: "only facts can be promoted — sessions live in memory" };
		}
		const abs = path.join(this.root, cleanRel);
		if (!existsSync(abs)) {
			return { ok: false, reason: "invalid-path", detail: `${cleanRel} does not exist` };
		}

		// Validate + resolve destination inside the KB root.
		// normalizeRel rejects "..", backslash-escapes, and the empty result;
		// the explicit leading-"/" check above rejects absolute paths; the
		// boundary-safe check below rejects prefix-siblings (e.g. "../kb-evil").
		const destRaw = dest.trim() || "memory";
		if (destRaw.startsWith("/")) {
			return { ok: false, reason: "invalid-path", detail: "dest must be relative to the KB root" };
		}
		const cleanDest = normalizeRel(destRaw);
		if (!cleanDest) {
			return { ok: false, reason: "invalid-path", detail: "dest must be a relative path inside the KB root" };
		}
		const kbRoot = resolveKbRoot();
		const kbRootResolved = path.resolve(kbRoot);
		const targetDir = path.resolve(kbRootResolved, cleanDest);
		if (!targetDir.startsWith(kbRootResolved + path.sep)) {
			return { ok: false, reason: "invalid-path", detail: "dest escapes the KB root" };
		}
		const memoryRootResolved = path.resolve(this.root);
		if (targetDir === memoryRootResolved || targetDir.startsWith(memoryRootResolved + path.sep)) {
			return { ok: false, reason: "memory-dest", detail: "dest must not be inside the memory store" };
		}
		const slugRaw = slug || path.basename(cleanRel).replace(/\.md$/, "");
		const slugClean = slugRaw.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
		if (!slugClean) return { ok: false, reason: "invalid-path", detail: "invalid slug" };

		// Idempotent: -2, -3... on collision.
		let candidate = path.join(targetDir, `${slugClean}.md`);
		let suffix = 2;
		while (existsSync(candidate)) {
			candidate = path.join(targetDir, `${slugClean}-${suffix}.md`);
			suffix++;
		}

		// Read source + build the stub.
		const raw = await readFile(abs, "utf8");
		const { frontmatter, body } = parseFrontmatter(raw);
		const title = (frontmatter?.name?.trim() || titleFor(raw, cleanRel) || slugClean).trim();
		const rawTags = frontmatter?.tags as unknown;
		const cats = Array.isArray(rawTags)
			? rawTags.filter((t): t is string => typeof t === "string" && t.trim() !== "").map((t) => t.trim())
			: typeof rawTags === "string"
				? rawTags.split(",").map((t: string) => t.trim()).filter(Boolean)
				: [];
		const tags = ["promoted", ...cats.filter((t) => t !== "promoted")];
		const created = (typeof frontmatter?.created === "string" ? frontmatter.created.split(" ")[0] : "") || today();
		const bodyQuoteLines: string[] = [];
		const lines = body.replace(/\r\n/g, "\n").split("\n");
		let startIdx = 0;
		if (lines.length > 0 && /^#{1,6}\s/.test(lines[0] ?? "")) startIdx = 1;
		for (let i = startIdx; i < lines.length; i++) {
			const line = (lines[i] ?? "").trim();
			if (!line) continue;
			bodyQuoteLines.push(line);
		}
		if (bodyQuoteLines.length === 0) bodyQuoteLines.push("(empty source)");
		const bodyQuote = bodyQuoteLines.map((l) => `> ${l}`).join("\n");
		const stub = [
			"---",
			"type: knowledge",
			`created: ${created}`,
			`updated: ${today()}`,
			`tags: [${tags.map((t) => JSON.stringify(t)).join(", ")}]`,
			"source: memory",
			`promoted-from: memory/${cleanRel}`,
			"---",
			"",
			`# ${title}`,
			"",
			"## Source",
			"",
			`memory/${cleanRel}`,
			"",
			bodyQuote,
			"",
		].join("\n");

		try {
			await mkdir(path.dirname(candidate), { recursive: true });
			const tmp = path.join(path.dirname(candidate), `.tmp-${process.pid}-${Date.now()}`);
			await writeFile(tmp, stub, "utf8");
			await rename(tmp, candidate);
		} catch (e) {
			return { ok: false, reason: "unknown", detail: e instanceof Error ? e.message : String(e) };
		}
		const promotedRel = path.relative(kbRoot, candidate).split(path.sep).join("/");
		return { ok: true, promotedPath: promotedRel };
	}
}
