import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { KbService } from "./kb-service.ts";

const ENV_KEYS = ["OMP_DECK_KB_ROOT", "HOME", "USERPROFILE"];

let saved: Record<string, string | undefined>;
let kbRoot: string;

beforeEach(() => {
	saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
	kbRoot = mkdtempSync(path.join(os.tmpdir(), "omp-deck-kb-lint-"));
	process.env.OMP_DECK_KB_ROOT = kbRoot;
	// Wall off homedir; the service always resolves against OMP_DECK_KB_ROOT.
	const tmpHome = mkdtempSync(path.join(os.tmpdir(), "omp-deck-kb-home-"));
	process.env.HOME = tmpHome;
	process.env.USERPROFILE = tmpHome;

	mkdirSync(path.join(kbRoot, "system"), { recursive: true });
	mkdirSync(path.join(kbRoot, "thoughts"), { recursive: true });
	// Canonical file with an unresolved wikilink and no frontmatter.
	writeFileSync(
		path.join(kbRoot, "system", "bad-linker.md"),
		"# Bad linker\n\nsee [[no-such-file]]\n",
		"utf8",
	);
	// Canonical file with unparseable frontmatter and a resolvable link.
	writeFileSync(
		path.join(kbRoot, "system", "bad-frontmatter.md"),
		"---\n  not: [valid yaml\n---\n\n# Body\n\n[[system/clean]]\n",
		"utf8",
	);
	// Canonical file with nothing but a resolved link and proper frontmatter.
	writeFileSync(
		path.join(kbRoot, "system", "clean.md"),
		"---\ntype: knowledge\ncreated: 2026-12-10\n---\n\n# Clean\n\n[[system/lesser]]\n",
		"utf8",
	);
	// Orphan canonical file: no links, no inbound.
	writeFileSync(
		path.join(kbRoot, "system", "orphan.md"),
		"---\ntype: knowledge\ncreated: 2026-12-10\n---\n\n# Orphan\n\nno links here\n",
		"utf8",
	);
	// Canonical file linked FROM clean.md: has an inbound edge.
	writeFileSync(
		path.join(kbRoot, "system", "lesser.md"),
		"---\ntype: knowledge\ncreated: 2026-12-10\n---\n\n# Lesser\n\n[[system/clean]]\n",
		"utf8",
	);
	// Thought file: exempt from type/created warnings and orphan detection.
	writeFileSync(
		path.join(kbRoot, "thoughts", "2026-12-10.md"),
		"---\ncreated: 2026-12-10\ncategories: [my-thoughts]\n---\n\n# 2026-12-10 — note\n\njust a thought\n",
		"utf8",
	);
});

afterEach(() => {
	for (const k of ENV_KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
});

describe("KbService lint", () => {
	test("flags unresolved links, frontmatter errors, and orphan files", async () => {
		const service = new KbService({ root: kbRoot });
		const report = await service.lint();

		expect(report.fileCount).toBe(6);
		expect(report.summary.unresolvedLinks).toBe(1);
		expect(report.summary.frontmatterErrors).toBe(1);
		expect(report.summary.frontmatterWarnings).toBe(2);
		expect(report.summary.orphans).toBe(2);

		const unresolved = report.findings.filter((f) => f.kind === "unresolved-link");
		expect(unresolved).toHaveLength(1);
		expect(unresolved[0]!.path).toBe("system/bad-linker.md");
		expect(unresolved[0]!.detail).toBe("no-such-file");
		expect(unresolved[0]!.reason).toBe("no-match");

		const errors = report.findings.filter((f) => f.kind === "frontmatter-error");
		expect(errors).toHaveLength(1);
		expect(errors[0]!.path).toBe("system/bad-frontmatter.md");

		// Only bad-linker.md (no frontmatter at all) gets the two warnings.
		// bad-frontmatter.md gets the frontmatter-error instead.
		const warnings = report.findings.filter((f) => f.kind === "frontmatter-warning");
		expect(warnings).toHaveLength(2);
		const warningPaths = new Set(warnings.map((f) => f.path));
		expect(warningPaths).toEqual(new Set(["system/bad-linker.md"]));

		// Orphan detection: bad-linker.md (its only link is unresolved, so
		// it counts 0 outbound) and orphan.md. clean, lesser, bad-frontmatter
		// are all linked; the thoughts file is exempt.
		const orphans = report.findings.filter((f) => f.kind === "orphan");
		expect(orphans).toHaveLength(2);
		const orphanPaths = new Set(orphans.map((f) => f.path));
		expect(orphanPaths).toEqual(new Set(["system/bad-linker.md", "system/orphan.md"]));
		expect(orphans.every((f) => f.detail.includes("inbound"))).toBe(true);
	});

	test("thoughts files get no type/created warnings and no orphan findings", async () => {
		const service = new KbService({ root: kbRoot });
		const report = await service.lint();

		for (const f of report.findings) {
			expect(f.path.startsWith("thoughts/")).toBe(false);
		}
	});
});
