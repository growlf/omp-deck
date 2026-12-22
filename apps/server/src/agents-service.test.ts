/**
 * Tier-1 service tests for agents-service.ts.
 *
 * resolveSdkAgentDir() reads PI_CODING_AGENT_DIR at call time, so the whole
 * service is exercised against a tmpdir agent dir via plain env override
 * (no dynamic-import seam is needed — the SDK is never imported here).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { Config } from "./config.ts";
import {
	AgentsService,
	isValidAgentSlug,
	resolveAgentDir,
	resolveAgentDirRoot,
} from "./agents-service.ts";

let tmpAgent = "";
let savedEnv: Record<string, string | undefined> = {};

function makeConfig(): Config {
	return {
		host: "127.0.0.1",
		port: 0,
		webPort: 5173,
		defaultCwd: tmpAgent,
		extraWorkspaces: [],
		devMode: false,
		idleTimeoutMs: 0,
		dbPath: path.join(tmpAgent, "deck.db"),
		uploadsRoot: path.join(tmpAgent, "uploads"),
		draftsRoot: path.join(tmpAgent, "drafts"),
		autoStartCommand: null,
	} as Config;
}

function encodeId(p: string): string {
	return Buffer.from(p, "utf8").toString("base64url").replace(/=+$/, "");
}

function writeAgentFile(name: string, frontmatter: Record<string, unknown>, body: string): string {
	const agentsDir = path.join(tmpAgent, "agents");
	fs.mkdirSync(agentsDir, { recursive: true });
	const filePath = path.join(agentsDir, `${name}.md`);
	const fm: Record<string, unknown> = { name, ...frontmatter };
	const yamlLines = Object.entries(fm)
		.map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
		.join("\n");
	fs.writeFileSync(filePath, `---\n${yamlLines}\n---\n\n${body}\n`, "utf8");
	return filePath;
}

beforeEach(() => {
	tmpAgent = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-agents-"));
	savedEnv = { PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR };
	process.env.PI_CODING_AGENT_DIR = tmpAgent;
});

afterEach(() => {
	const saved = savedEnv.PI_CODING_AGENT_DIR;
	if (saved === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = saved;
	try { fs.rmSync(tmpAgent, { recursive: true, force: true }); } catch {}
});

describe("isValidAgentSlug", () => {
	test("accepts valid slugs", () => {
		expect(isValidAgentSlug("reviewer")).toBe(true);
		expect(isValidAgentSlug("code-reviewer.v2")).toBe(true);
		expect(isValidAgentSlug("a_b")).toBe(true);
	});

	test("rejects invalid slugs", () => {
		expect(isValidAgentSlug("")).toBe(false);
		expect(isValidAgentSlug(".")).toBe(false);
		expect(isValidAgentSlug("..")).toBe(false);
		expect(isValidAgentSlug("bad/slug")).toBe(false);
		expect(isValidAgentSlug("bad\\slug")).toBe(false);
		expect(isValidAgentSlug("-bad")).toBe(false);
		expect(isValidAgentSlug("bad name")).toBe(false);
		expect(isValidAgentSlug("a".repeat(65))).toBe(false);
	});
});

describe("resolveAgentDirRoot/resolveAgentDir", () => {
	test("points at the override agent dir and its agents subfolder", () => {
		expect(resolveAgentDirRoot(makeConfig())).toBe(tmpAgent);
		expect(resolveAgentDir(makeConfig())).toBe(path.join(tmpAgent, "agents"));
	});
});

describe("listAgents", () => {
	test("returns an empty listing when the override dir has no agents", async () => {
		const service = new AgentsService(makeConfig());
		const result = await service.listAgents();
		expect(result.agents).toEqual([]);
	});

	test("lists a real agent file with name, fileName, agentPath and frontmatter", async () => {
		const filePath = writeAgentFile("reviewer", { description: "reviews code", model: "claude-sonnet-4-5" }, "review body");
		const service = new AgentsService(makeConfig());
		const result = await service.listAgents();
		expect(result.agents).toHaveLength(1);
		const agent = result.agents[0]!;
		expect(agent.name).toBe("reviewer");
		expect(agent.fileName).toBe("reviewer.md");
		expect(agent.agentPath).toBe(filePath);
		expect(agent.frontmatter.description).toBe("reviews code");
		expect(agent.frontmatter.model).toBe("claude-sonnet-4-5");
		expect(agent.enabled).toBe(true);
	});

	test("sorts agents by name and ignores non-.md files", async () => {
		writeAgentFile("zeta", { description: "z" }, "z body");
		writeAgentFile("alpha", { description: "a" }, "a body");
		fs.writeFileSync(path.join(tmpAgent, "agents", "ignored.txt"), "not an agent", "utf8");
		const service = new AgentsService(makeConfig());
		const result = await service.listAgents();
		expect(result.agents.map((a) => a.name)).toEqual(["alpha", "zeta"]);
	});
});

describe("getAgentDetail", () => {
	test("reads the body and frontmatter for a listed agent", async () => {
		writeAgentFile("scout", { description: "scouts around" }, "scout body");
		const service = new AgentsService(makeConfig());
		const { agents } = await service.listAgents();
		const detail = await service.getAgentDetail(agents[0]!.id);
		expect(detail).toBeDefined();
		expect(detail!.name).toBe("scout");
		expect(detail!.body.trim()).toBe("scout body");
		expect(detail!.frontmatter.description).toBe("scouts around");
	});

	test("returns undefined for a bogus id", async () => {
		const service = new AgentsService(makeConfig());
		expect(await service.getAgentDetail("not-a-valid-id")).toBeUndefined();
	});

	test("returns undefined for an id pointing outside the managed dir", async () => {
		const service = new AgentsService(makeConfig());
		const outside = encodeId("/tmp/totally-outside-agent-dir.md");
		expect(await service.getAgentDetail(outside)).toBeUndefined();
	});
});

describe("createAgent", () => {
	test("creates the agent file and re-reads the detail", async () => {
		const service = new AgentsService(makeConfig());
		const created = await service.createAgent({ name: "new-agent", description: "brand new", body: "new body" });
		expect(fs.existsSync(path.join(tmpAgent, "agents", "new-agent.md"))).toBe(true);
		expect(created.id).toBeDefined();
		expect(created.body.trim()).toBe("new body");
	});

	test("rejects an invalid slug with 400", async () => {
		const service = new AgentsService(makeConfig());
		await expect(service.createAgent({ name: "bad/slug", description: "nope" })).rejects.toMatchObject({ status: 400 });
	});

	test("rejects a bare agent with 400", async () => {
		const service = new AgentsService(makeConfig());
		await expect(service.createAgent({ name: "bare-agent" })).rejects.toMatchObject({ status: 400 });
	});

	test("rejects a duplicate with 409", async () => {
		const service = new AgentsService(makeConfig());
		await service.createAgent({ name: "dup-agent", description: "first" });
		await expect(service.createAgent({ name: "dup-agent", description: "second" })).rejects.toMatchObject({ status: 409 });
	});
});

describe("updateAgent", () => {
	test("rewrites the description and keeps the body", async () => {
		const service = new AgentsService(makeConfig());
		const created = await service.createAgent({ name: "update-agent", description: "old description", body: "old body" });
		const updated = await service.updateAgent(created.id, { description: "new description" });
		expect(updated.frontmatter.description).toBe("new description");
		expect(updated.body.trim()).toBe("old body");
		const raw = fs.readFileSync(path.join(tmpAgent, "agents", "update-agent.md"), "utf8");
		expect(raw).toContain("new description");
		expect(raw).not.toContain("old description");
	});

	test("renames the file when the name patch changes the slug", async () => {
		const service = new AgentsService(makeConfig());
		const created = await service.createAgent({ name: "before-rename", description: "to rename", body: "body" });
		const updated = await service.updateAgent(created.id, { name: "after-rename" });
		expect(fs.existsSync(path.join(tmpAgent, "agents", "before-rename.md"))).toBe(false);
		expect(fs.existsSync(path.join(tmpAgent, "agents", "after-rename.md"))).toBe(true);
		expect(updated.name).toBe("after-rename");
	});

	test("rejects a rename that would clobber an existing agent with 409", async () => {
		const service = new AgentsService(makeConfig());
		await service.createAgent({ name: "taken", description: "taken" });
		const created = await service.createAgent({ name: "victim", description: "victim", body: "body" });
		await expect(service.updateAgent(created.id, { name: "taken" })).rejects.toMatchObject({ status: 409 });
	});

	test("rejects a missing agent with 404", async () => {
		const service = new AgentsService(makeConfig());
		const bogus = encodeId(path.join(tmpAgent, "agents", "ghost.md"));
		await expect(service.updateAgent(bogus, { description: "x" })).rejects.toMatchObject({ status: 404 });
	});
});

describe("deleteAgent", () => {
	test("removes the agent file", async () => {
		const service = new AgentsService(makeConfig());
		const created = await service.createAgent({ name: "delete-agent", description: "doomed" });
		expect(fs.existsSync(path.join(tmpAgent, "agents", "delete-agent.md"))).toBe(true);
		await service.deleteAgent(created.id);
		expect(fs.existsSync(path.join(tmpAgent, "agents", "delete-agent.md"))).toBe(false);
	});

	test("rejects a bogus id with 400", async () => {
		const service = new AgentsService(makeConfig());
		await expect(service.deleteAgent("not-a-valid-id")).rejects.toMatchObject({ status: 400 });
	});

	test("rejects an id pointing outside the managed dir with 400", async () => {
		const service = new AgentsService(makeConfig());
		const outside = encodeId("/tmp/totally-outside-agent-dir.md");
		await expect(service.deleteAgent(outside)).rejects.toMatchObject({ status: 400 });
	});
});
