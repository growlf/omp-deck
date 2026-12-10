import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { KbService } from "./kb-service.ts";

const ENV_KEYS = ["OMP_DECK_KB_ROOT", "HOME", "USERPROFILE"];

let saved: Record<string, string | undefined>;
let kbRoot: string;

beforeEach(() => {
	saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
	kbRoot = mkdtempSync(path.join(os.tmpdir(), "omp-deck-kb-promote-"));
	process.env.OMP_DECK_KB_ROOT = kbRoot;
	const tmpHome = mkdtempSync(path.join(os.tmpdir(), "omp-deck-kb-home-"));
	process.env.HOME = tmpHome;
	process.env.USERPROFILE = tmpHome;

	mkdirSync(path.join(kbRoot, "thoughts"), { recursive: true });
	mkdirSync(path.join(kbRoot, "articles"), { recursive: true });
	// Canonical file (NOT a thought) for the not-a-thought case.
	writeFileSync(
		path.join(kbRoot, "articles", "existing.md"),
		"---\ntype: knowledge\ncreated: 2026-12-10\n---\n\n# Existing\n\nalready here\n",
		"utf8",
	);
	// Thought file with a title line, a body, and categories.
	writeFileSync(
		path.join(kbRoot, "thoughts", "2026-12-10.md"),
		"---\ncreated: 2026-12-10\ncategories: [my-thoughts, infra]\n---\n\n# 2026-12-10 — daemon restart notes\n\nnotes about the restart\n",
		"utf8",
	);
});

afterEach(() => {
	for (const k of ENV_KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
});

describe("KbService promote", () => {
	test("promotes a thought to a stub article with frontmatter + back-link", async () => {
		const service = new KbService({ root: kbRoot });
		// Capture the thought content before promote.
		const thoughtBefore = readFileSync(path.join(kbRoot, "thoughts", "2026-12-10.md"), "utf8");

		const result = await service.promote("thoughts/2026-12-10.md");

		expect(result.ok).toBe(true);
		expect(result.promotedPath).toBe("2026-12-10-daemon-restart.md");
		const promoted = readFileSync(path.join(kbRoot, result.promotedPath!), "utf8");
		expect(promoted).toContain("type: knowledge");
		expect(promoted).toContain("created: 2026-12-10");
		expect(promoted).toContain("promoted-from: thoughts/2026-12-10.md");
		expect(promoted).toContain("tags: [");
		expect(promoted).toContain("promoted");
		expect(promoted).toContain("my-thoughts");
		expect(promoted).toContain("infra");
		// The article links back to the thought.
		expect(promoted).toContain("[[thoughts/2026-12-10.md]]");
		expect(promoted).toContain("daemon restart notes");
		expect(promoted).toContain("notes about the restart");
		// Source thought never mutates.
		expect(readFileSync(path.join(kbRoot, "thoughts", "2026-12-10.md"), "utf8")).toBe(thoughtBefore);
	});

	test("promotes into an explicit destination subtree", async () => {
		const service = new KbService({ root: kbRoot });
		const result = await service.promote("thoughts/2026-12-10.md", "articles");

		expect(result.ok).toBe(true);
		expect(result.promotedPath).toBe("articles/2026-12-10-daemon-restart.md");
		expect(existsSync(path.join(kbRoot, "articles", "2026-12-10-daemon-restart.md"))).toBe(true);
	});

	test("rejects a source that is not under thoughts/", async () => {
		const service = new KbService({ root: kbRoot });
		const result = await service.promote("articles/existing.md");

		expect(result.ok).toBe(false);
		expect(result.reason).toBe("not-a-thought");
	});

	test("rejects a destination inside thoughts/", async () => {
		const service = new KbService({ root: kbRoot });
		const result = await service.promote("thoughts/2026-12-10.md", "thoughts");

		expect(result.ok).toBe(false);
		expect(result.reason).toBe("thoughts-dest");
	});

	test("rejects an empty/invalid source path", async () => {
		const service = new KbService({ root: kbRoot });
		const result = await service.promote("");

		expect(result.ok).toBe(false);
		expect(result.reason).toBe("invalid-path");
	});

	test("picks an idempotent suffix when the slug already exists", async () => {
		const service = new KbService({ root: kbRoot });
		const first = await service.promote("thoughts/2026-12-10.md");
		const second = await service.promote("thoughts/2026-12-10.md");

		expect(first.ok).toBe(true);
		expect(second.ok).toBe(true);
		expect(first.promotedPath).not.toBe(second.promotedPath);
		expect(second.promotedPath).toContain("-2.md");
	});
});
