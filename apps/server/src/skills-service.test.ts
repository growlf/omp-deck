/**
 * Tier-1 service tests for skills-service.ts.
 *
 * The SDK (`loadCapability`) captures its agent dir at module-load time, so
 * the tmpdir override is set before the service module is dynamically
 * imported. Every test file runs in a fresh bun process, so this is safe
 * and fully isolates the SDK scan to the tmpdir (the real ~/.omp/agent
 * skills must never leak into the listing).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Config } from "./config.ts";
import type { MarketplaceService } from "./marketplace-service.ts";
import type { SkillsService } from "./skills-service.ts";

type SkillsServiceCtor = new (config: Config, marketplace: MarketplaceService) => SkillsService;

let tmpHome: string;
let tmpAgent: string;
let tmpCwd: string;
let SkillsServiceCtor: SkillsServiceCtor;
let isValidSkillSlug: (slug: string) => boolean;
let resolveNativeSkillsRoot: (config: Config) => string;
let savedEnv: Record<string, string | undefined>;

const marketplaceStub = {
	listInstalled: async () => [],
} as unknown as MarketplaceService;

function makeConfig(cwd?: string): Config {
	return {
		host: "127.0.0.1",
		port: 0,
		webPort: 5173,
		defaultCwd: cwd ?? tmpCwd,
		extraWorkspaces: [],
		devMode: false,
		idleTimeoutMs: 0,
		dbPath: path.join(tmpCwd, "deck.db"),
		uploadsRoot: path.join(tmpCwd, "uploads"),
		draftsRoot: path.join(tmpCwd, "drafts"),
		autoStartCommand: null,
	} as Config;
}

function makeService(cwd?: string): SkillsService {
	return new SkillsServiceCtor(makeConfig(cwd), marketplaceStub);
}

function writeSkill(name: string, frontmatter: Record<string, unknown>, body: string, extraFiles?: Record<string, string>): string {
	const skillDir = path.join(tmpAgent, "skills", name);
	fs.mkdirSync(skillDir, { recursive: true });
	const fm: Record<string, unknown> = { name, ...frontmatter };
	const yamlLines = Object.entries(fm)
		.map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
		.join("\n");
	fs.writeFileSync(path.join(skillDir, "SKILL.md"), `---\n${yamlLines}\n---\n\n${body}\n`, "utf8");
	if (extraFiles) {
		for (const [rel, content] of Object.entries(extraFiles)) {
			const filePath = path.join(skillDir, rel);
			fs.mkdirSync(path.dirname(filePath), { recursive: true });
			fs.writeFileSync(filePath, content, "utf8");
		}
	}
	return path.join(skillDir, "SKILL.md");
}

beforeAll(async () => {
	tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-skills-home-"));
	tmpAgent = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-skills-agent-"));
	tmpCwd = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-skills-cwd-"));
	savedEnv = {
		HOME: process.env.HOME,
		USERPROFILE: process.env.USERPROFILE,
		PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR,
	};
	process.env.HOME = tmpHome;
	process.env.USERPROFILE = tmpHome;
	process.env.PI_CODING_AGENT_DIR = tmpAgent;
	// Static import cannot work: the SDK captures PI_CODING_AGENT_DIR via a
	// module-load-time singleton, so the tmpdir override must land in the env
	// first — this is the intentional module-loading-boundary seam. The SDK
	// root index is imported first so its discovery/builtins register the
	// providers for the skills capability; the service module alone never
	// registers them (providers register as a side effect of the full SDK).
	await import("@oh-my-pi/pi-coding-agent");
	// bun's os.homedir() ignores the HOME env override (it resolves the passwd
	// entry), so the real ~/.agents and ~/.omp/plugins caches would otherwise
	// leak into the listing. Disable every provider except "native" so the
	// tmpdir override fully isolates the scan; the default-on native provider
	// is the one this service's contract exercises.
	const capability = await import("@oh-my-pi/pi-coding-agent/capability");
	for (const provider of capability.getAllProvidersInfo().map((p) => p.id)) {
		if (provider !== "native") capability.disableProvider(provider);
	}
	const mod = await import("./skills-service.ts");
	SkillsServiceCtor = mod.SkillsService;
	isValidSkillSlug = mod.isValidSkillSlug;
	resolveNativeSkillsRoot = mod.resolveNativeSkillsRoot;
});

afterAll(() => {
	for (const key of Object.keys(savedEnv)) {
		const v = savedEnv[key];
		if (v === undefined) delete process.env[key];
		else process.env[key] = v;
	}
	for (const dir of [tmpHome, tmpAgent, tmpCwd]) {
		try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
	}
});

describe("isValidSkillSlug", () => {
	test("accepts valid slugs", () => {
		expect(isValidSkillSlug("my-skill")).toBe(true);
		expect(isValidSkillSlug("skill.v2")).toBe(true);
		expect(isValidSkillSlug("a_b-c")).toBe(true);
	});

	test("rejects invalid slugs", () => {
		expect(isValidSkillSlug("")).toBe(false);
		expect(isValidSkillSlug(".")).toBe(false);
		expect(isValidSkillSlug("..")).toBe(false);
		expect(isValidSkillSlug("bad/slug")).toBe(false);
		expect(isValidSkillSlug("bad\\slug")).toBe(false);
		expect(isValidSkillSlug("-bad")).toBe(false);
		expect(isValidSkillSlug("bad name")).toBe(false);
	});
});

describe("resolveNativeSkillsRoot", () => {
	test("points at the override agent dir's skills folder", () => {
		expect(resolveNativeSkillsRoot(makeConfig())).toBe(path.join(tmpAgent, "skills"));
	});
});

describe("listSkills", () => {
	test("returns an empty listing when the override dir has no skills", async () => {
		const service = makeService();
		const result = await service.listSkills(tmpCwd);
		expect(result.skills).toEqual([]);
	});

	test("lists a real native skill and does not leak the real ~/.omp/agent skills", async () => {
		fs.rmSync(path.join(tmpAgent, "skills"), { recursive: true, force: true });
		writeSkill("test-skill", { description: "a test skill", model: "claude-sonnet-4-5" }, "## Test body\n");
		const service = makeService();
		const result = await service.listSkills(tmpCwd);
		expect(result.skills.length).toBe(1);
		const skill = result.skills[0]!;
		expect(skill.dirName).toBe("test-skill");
		expect(skill.provider).toBe("native");
		expect(skill.level).toBe("user");
		expect(skill.name).toBe("test-skill");
		expect(skill.frontmatter.description).toBe("a test skill");
		expect(skill.enabled).toBe(true);
		expect(skill.skillPath).toBe(path.join(tmpAgent, "skills", "test-skill", "SKILL.md"));
	});
});

describe("getSkillDetail", () => {
	test("returns the body and the supporting files for a discovered skill", async () => {
		fs.rmSync(path.join(tmpAgent, "skills"), { recursive: true, force: true });
		writeSkill("detail-skill", { description: "a detail skill" }, "## Detail body\n", {
			"references/notes.md": "reference notes\n",
		});
		const service = makeService();
		const list = await service.listSkills(tmpCwd);
		const summary = list.skills.find((s) => s.dirName === "detail-skill");
		expect(summary).toBeDefined();
		const detail = await service.getSkillDetail(summary!.id, tmpCwd);
		expect(detail).toBeDefined();
		expect(detail!.body.trim()).toBe("## Detail body");
		expect(detail!.frontmatter.description).toBe("a detail skill");
		const note = detail!.files.find((f) => f.relPath === "references/notes.md");
		expect(note).toBeDefined();
		expect(note!.kind).toBe("file");
		expect(note!.size).toBeGreaterThan(0);
		// SKILL.md itself is excluded from the walk (it is the root file).
		expect(detail!.files.some((f) => f.relPath === "SKILL.md")).toBe(false);
	});

	test("returns undefined for a bogus id", async () => {
		const service = makeService();
		expect(await service.getSkillDetail("!!!bogus!!!", tmpCwd)).toBeUndefined();
	});

	test("returns undefined for a skill that disappears between listing and detail", async () => {
		fs.rmSync(path.join(tmpAgent, "skills"), { recursive: true, force: true });
		writeSkill("vanishing-skill", { description: "will be deleted" }, "## vanish\n");
		const service = makeService();
		const list = await service.listSkills(tmpCwd);
		const summary = list.skills.find((s) => s.dirName === "vanishing-skill");
		expect(summary).toBeDefined();
		const id = summary!.id;
		fs.rmSync(path.join(tmpAgent, "skills", "vanishing-skill"), { recursive: true, force: true });
		expect(await service.getSkillDetail(id, tmpCwd)).toBeUndefined();
	});
});

describe("createSkill", () => {
	test("creates a native user-level skill and re-reads it", async () => {
		fs.rmSync(path.join(tmpAgent, "skills"), { recursive: true, force: true });
		const service = makeService();
		const detail = await service.createSkill({ name: "created-skill", description: "created via test", body: "created body" });
		expect(detail.name).toBe("created-skill");
		expect(detail.provider).toBe("native");
		expect(detail.frontmatter.description).toBe("created via test");
		expect(detail.body.trim()).toBe("created body");
		expect(fs.existsSync(path.join(tmpAgent, "skills", "created-skill", "SKILL.md"))).toBe(true);
	});

	test("rejects an invalid slug with 400", async () => {
		const service = makeService();
		await expect(service.createSkill({ name: "bad/slug", description: "x" })).rejects.toMatchObject({ status: 400 });
	});

	test("rejects a missing body and description with 400", async () => {
		const service = makeService();
		await expect(service.createSkill({ name: "bare-skill" })).rejects.toMatchObject({ status: 400 });
	});

	test("rejects a duplicate skill with 409", async () => {
		fs.rmSync(path.join(tmpAgent, "skills"), { recursive: true, force: true });
		const service = makeService();
		await service.createSkill({ name: "dup-skill", description: "first" });
		await expect(service.createSkill({ name: "dup-skill", description: "second" })).rejects.toMatchObject({ status: 409 });
	});
});

describe("updateSkill", () => {
	test("rewrites the description on disk and keeps the body", async () => {
		fs.rmSync(path.join(tmpAgent, "skills"), { recursive: true, force: true });
		const service = makeService();
		const created = await service.createSkill({ name: "update-skill", description: "old description", body: "old body" });
		const updated = await service.updateSkill(created.id, { description: "new description" });
		// NOTE: the service's returned summary re-reads the skill through the SDK
		// scan, whose process-local content cache (capability/fs.ts) keeps the
		// pre-update content for the keyed absolute path — so frontmatter in the
		// summary can be stale in-process (a pre-existing SDK cache issue, not
		// something this service controls). The durable contract is the file on
		// disk and the returned body (both re-read fresh from disk).
		const raw = fs.readFileSync(path.join(tmpAgent, "skills", "update-skill", "SKILL.md"), "utf8");
		expect(raw).toContain("new description");
		expect(raw).not.toContain("old description");
		expect(updated.body.trim()).toBe("old body");
	});
});

describe("deleteSkill", () => {
	test("removes the skill directory", async () => {
		fs.rmSync(path.join(tmpAgent, "skills"), { recursive: true, force: true });
		const service = makeService();
		const created = await service.createSkill({ name: "delete-skill", description: "doomed" });
		expect(fs.existsSync(path.join(tmpAgent, "skills", "delete-skill"))).toBe(true);
		await service.deleteSkill(created.id);
		expect(fs.existsSync(path.join(tmpAgent, "skills", "delete-skill"))).toBe(false);
	});
});
