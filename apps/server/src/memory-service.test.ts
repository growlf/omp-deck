import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { MemoryService, resolveMemoryRoot } from "./memory-service.ts";

const ENV_KEYS = ["OMP_DECK_MEMORY_ROOT", "OMP_DECK_KB_ROOT", "HOME", "USERPROFILE", "OMP_DECK_DATA_DIR"];

let saved: Record<string, string | undefined>;
let memoryRoot: string;
let kbRoot: string;

beforeEach(() => {
	saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
	memoryRoot = mkdtempSync(path.join(os.tmpdir(), "omp-deck-memory-"));
	kbRoot = mkdtempSync(path.join(os.tmpdir(), "omp-deck-memory-kb-"));
	process.env.OMP_DECK_MEMORY_ROOT = memoryRoot;
	process.env.OMP_DECK_KB_ROOT = kbRoot;
	delete process.env.OMP_DECK_DATA_DIR;
	const tmpHome = mkdtempSync(path.join(os.tmpdir(), "omp-deck-memory-home-"));
	process.env.HOME = tmpHome;
	process.env.USERPROFILE = tmpHome;
});

afterEach(() => {
	for (const k of ENV_KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
});

describe("MemoryService", () => {
	test("initialize seeds the store and getStatus reports it", async () => {
		const service = new MemoryService({ root: memoryRoot });
		const status = await service.initialize();
		expect(status.exists).toBe(true);
		expect(status.fileCount).toBe(0);
		expect(existsSync(path.join(memoryRoot, "facts"))).toBe(true);
		expect(existsSync(path.join(memoryRoot, "sessions"))).toBe(true);
		expect(existsSync(path.join(memoryRoot, "preferences"))).toBe(true);
		expect(existsSync(path.join(memoryRoot, "index.md"))).toBe(true);
	});

	test("saveFile creates a fact and rebuilds the index hub", async () => {
		const service = new MemoryService({ root: memoryRoot });
		await service.initialize();
		const result = await service.saveFile(
			"facts/dark-mode.md",
			"---\nname: Dark mode preference\ntype: fact\ncreated: 2026-12-10\ntags: [ui, prefs]\n---\n\nUser prefers dark mode everywhere.\n",
			"create",
		);
		expect(result).toMatchObject({ ok: true, path: "facts/dark-mode.md", kind: "fact", created: true });
		const index = readFileSync(path.join(memoryRoot, "index.md"), "utf8");
		expect(index).toContain("[Dark mode preference](facts/dark-mode.md)");
		expect(index).toContain("Dark mode preference");
	});

	test("saveFile rejects index.md creation and conflict in create mode", async () => {
		const service = new MemoryService({ root: memoryRoot });
		await service.initialize();
		const gen = await service.saveFile("index.md", "---\ntype: hub\n---\n", "create");
		expect(gen.ok).toBe(false);
		expect(gen.reason).toBe("invalid-path");

		await service.saveFile("facts/existing.md", "---\nname: Existing\n---\nbody\n", "create");
		const conflict = await service.saveFile("facts/existing.md", "---\nname: Again\n---\nbody\n", "create");
		expect(conflict).toMatchObject({ ok: false, reason: "conflict" });
	});

	test("saveFile validates frontmatter and update-mode not-found", async () => {
		const service = new MemoryService({ root: memoryRoot });
		await service.initialize();
		const bad = await service.saveFile("facts/bad.md", "---\n  not: [valid yaml\n---\nbody\n", "create");
		expect(bad).toMatchObject({ ok: false, reason: "invalid-frontmatter" });

		const missing = await service.saveFile("facts/nope.md", "---\nname: N\n---\nbody\n", "update");
		expect(missing).toMatchObject({ ok: false, reason: "not-found" });
	});

	test("search finds entries by title and tags", async () => {
		const service = new MemoryService({ root: memoryRoot });
		await service.initialize();
		await service.saveFile("facts/dark-mode.md", "---\nname: Dark mode preference\ntype: fact\ncreated: 2026-12-10\ntags: [ui, prefs]\n---\n\nUser prefers dark mode.\n", "create");
		const byTitle = await service.search("dark");
		expect(byTitle.totalMatches).toBeGreaterThan(0);
		expect(byTitle.results[0]?.matchKind).toBe("title");
		const byTag = await service.search("ui");
		expect(byTag.results.some((r) => r.matchKind === "tag")).toBe(true);
	});

	test("promote copies a fact into the KB as a stub article", async () => {
		const service = new MemoryService({ root: memoryRoot });
		await service.initialize();
		await service.saveFile("facts/dark-mode.md", "---\nname: Dark mode preference\ntype: fact\ncreated: 2026-12-10\ntags: [ui]\n---\n\n# Dark mode\n\nUser prefers dark mode everywhere.\n", "create");

		const result = await service.promote("facts/dark-mode.md", "memory", "dark-mode");
		expect(result.ok).toBe(true);
		expect(result.promotedPath).toBe("memory/dark-mode.md");
		const stub = readFileSync(path.join(kbRoot, "memory", "dark-mode.md"), "utf8");
		expect(stub).toContain("type: knowledge");
		expect(stub).toContain("created: 2026-12-10");
		expect(stub).toContain("promoted-from: memory/facts/dark-mode.md");
		expect(stub).toContain("# Dark mode preference");
		expect(stub).toContain("User prefers dark mode everywhere.");
		expect(stub).toContain("source: memory");
	});

	test("promote rejects sessions and missing files", async () => {
		const service = new MemoryService({ root: memoryRoot });
		await service.initialize();
		await service.saveFile("sessions/2026-12-10.md", "---\nname: Session\ntype: session\n---\n\nnotes\n", "create");
		const session = await service.promote("sessions/2026-12-10.md");
		expect(session).toMatchObject({ ok: false, reason: "not-a-fact" });

		const missing = await service.promote("facts/does-not-exist.md");
		expect(missing).toMatchObject({ ok: false, reason: "invalid-path" });
	});

	test("promote appends -2 on collision instead of overwriting", async () => {
		const service = new MemoryService({ root: memoryRoot });
		await service.initialize();
		await service.saveFile("facts/dark-mode.md", "---\nname: Dark mode\ntype: fact\ncreated: 2026-12-10\n---\n\nbody\n", "create");
		await service.promote("facts/dark-mode.md", "memory", "dark-mode");
		const again = await service.promote("facts/dark-mode.md", "memory", "dark-mode");
		expect(again.ok).toBe(true);
		expect(again.promotedPath).toBe("memory/dark-mode-2.md");
	});

	test("promote refuses a destination inside the memory store", async () => {
		// Memory root lives inside the KB root here — a dest that resolves into
		// it must be refused rather than clobbering memory with articles.
		const nested = path.join(kbRoot, "nested-memory");
		mkdirSync(nested, { recursive: true });
		const service = new MemoryService({ root: nested });
		await service.initialize();
		await service.saveFile("facts/x.md", "---\nname: X\ntype: fact\ncreated: 2026-12-10\n---\nbody\n", "create");
		const result = await service.promote("facts/x.md", "nested-memory");
		expect(result).toMatchObject({ ok: false, reason: "memory-dest" });
	});

	test("promote refuses destinations outside the KB root", async () => {
		const service = new MemoryService({ root: memoryRoot });
		await service.initialize();
		await service.saveFile("facts/dark-mode.md", "---\nname: Dark mode\ntype: fact\ncreated: 2026-12-10\n---\nbody\n", "create");
		// A sibling prefixed by the KB root name must not pass a raw startsWith —
		// normalizeRel refuses any ".." dest regardless of the sibling name.
		const escape = await service.promote("facts/dark-mode.md", "../kb-evil");
		expect(escape).toMatchObject({ ok: false, reason: "invalid-path" });
		const absolute = await service.promote("facts/dark-mode.md", "/etc");
		expect(absolute).toMatchObject({ ok: false, reason: "invalid-path" });
		const dot = await service.promote("facts/dark-mode.md", ".");
		expect(dot).toMatchObject({ ok: false, reason: "invalid-path" });
	});

	test("promote writes into a nested destination inside the KB root", async () => {
		const service = new MemoryService({ root: memoryRoot });
		await service.initialize();
		await service.saveFile("facts/dark-mode.md", "---\nname: Dark mode\ntype: fact\ncreated: 2026-12-10\n---\nbody\n", "create");
		const result = await service.promote("facts/dark-mode.md", "sub/deep");
		expect(result.ok).toBe(true);
		expect(result.promotedPath).toBe("sub/deep/dark-mode.md");
		expect(readFileSync(path.join(kbRoot, "sub", "deep", "dark-mode.md"), "utf8")).toContain("promoted-from: memory/facts/dark-mode.md");
	});
});
