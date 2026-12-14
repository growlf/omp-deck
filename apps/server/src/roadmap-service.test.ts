import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { RoadmapService, resolveRoadmapPath } from "./roadmap-service.ts";

const ENV_KEYS = ["OMP_DECK_ROADMAP_PATH"];

let saved: Record<string, string | undefined>;
let dir: string;

beforeEach(() => {
	saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
	dir = mkdtempSync(path.join(os.tmpdir(), "omp-deck-roadmap-"));
	delete process.env.OMP_DECK_ROADMAP_PATH;
});

afterEach(() => {
	for (const k of ENV_KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
	rmSync(dir, { recursive: true, force: true });
});

describe("resolveRoadmapPath", () => {
	test("defaults to <cwd>/ROADMAP.md", () => {
		expect(resolveRoadmapPath()).toBe(path.resolve(process.cwd(), "ROADMAP.md"));
	});

	test("env var overrides the default", () => {
		const override = path.join(os.tmpdir(), "omp-deck-elsewhere", "ROADMAP.md");
		process.env.OMP_DECK_ROADMAP_PATH = override;
		expect(resolveRoadmapPath()).not.toBe(path.resolve(process.cwd(), "ROADMAP.md"));
		expect(resolveRoadmapPath()).toBe(path.resolve(override));
	});

	test("relative env var resolves against cwd", () => {
		process.env.OMP_DECK_ROADMAP_PATH = "docs/ROADMAP.md";
		expect(resolveRoadmapPath()).toBe(path.resolve(process.cwd(), "docs/ROADMAP.md"));
	});
});

describe("RoadmapService.read", () => {
	test("returns exists:false when the file is missing", async () => {
		const service = new RoadmapService({ absolutePath: path.join(dir, "missing.md") });
		const r = await service.read();
		expect(r.exists).toBe(false);
		expect(r.body).toBe("");
		expect(r.rawContent).toBe("");
		expect(r.title).toBe("Roadmap");
	});

	test("title comes from the first # heading and mtime is present", async () => {
		const file = path.join(dir, "ROADMAP.md");
		writeFileSync(file, "# My Roadmap v2\n\n## Section\n\nBody text.\n");
		const service = new RoadmapService({ absolutePath: file });
		const r = await service.read();
		expect(r.exists).toBe(true);
		expect(r.title).toBe("My Roadmap v2");
		expect(r.body).toContain("## Section");
		expect(r.body).toContain("# My Roadmap v2");
		expect(r.mtime).toBeDefined();
	});

	test("leading frontmatter block is stripped from body", async () => {
		const file = path.join(dir, "ROADMAP.md");
		writeFileSync(file, "---\nname: thing\n---\n# Heading\n\nBody.\n");
		const service = new RoadmapService({ absolutePath: file });
		const r = await service.read();
		expect(r.exists).toBe(true);
		expect(r.body.startsWith("---")).toBe(false);
		expect(r.body).toContain("# Heading");
		expect(r.rawContent).toContain("name: thing");
	});
});
