import { describe, test, expect } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

const STARTER_DIR = path.resolve(import.meta.dir, "..", "..", "..", "starter-skills");

function starterDirs(): string[] {
	return fs.readdirSync(STARTER_DIR, { withFileTypes: true })
		.filter((e) => e.isDirectory())
		.map((e) => e.name)
		.sort();
}

function frontmatter(skillPath: string): { name?: string; description?: string } {
	const text = fs.readFileSync(skillPath, "utf8");
	const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!match) return {};
	const fm: { name?: string; description?: string } = {};
	const name = match[1]!.match(/^name:\s*(.+)$/m);
	const desc = match[1]!.match(/^description:\s*(.+)$/m);
	if (name) fm.name = name[1]!.trim().replace(/^["']|["']$/g, "");
	if (desc) fm.description = desc[1]!.trim().replace(/^["']|["']$/g, "");
	return fm;
}

describe("starter-skills", () => {
	test("every starter has a SKILL.md whose frontmatter name matches the dir", () => {
		const dirs = starterDirs();
		expect(dirs.length).toBeGreaterThan(0);
		for (const dir of dirs) {
			const skillPath = path.join(STARTER_DIR, dir, "SKILL.md");
			expect(fs.existsSync(skillPath)).toBe(true);
			const fm = frontmatter(skillPath);
			expect(fm.name).toBe(dir);
			expect(fm.description && fm.description.length > 0).toBe(true);
		}
	});

	test("omp-deck-inbox ships its bundled add-item.sh, executable", () => {
		const scriptPath = path.join(STARTER_DIR, "omp-deck-inbox", "scripts", "add-item.sh");
		expect(fs.existsSync(scriptPath)).toBe(true);
		const mode = fs.statSync(scriptPath).mode & 0o111;
		if (process.platform !== "win32") {
			expect(mode).not.toBe(0);
		}
	});
});
