/**
 * Subagent personas — one Markdown file per agent at
 * `<agentDir>/agents/<name>.md` (frontmatter: name/description/tools/model/
 * thinkingLevel, body: the system prompt). Read-only by construction on the
 * discovery path; a separate write path exists so the deck can manage the
 * user's own agent directory the same way it manages user skills.
 *
 * The agent dir is the exact folder the CLI reads (~/.omp/agent/agents/), so
 * writes here are immediately visible to omp with no restart and no sync.
 */

import { readdir, readFile, rm, stat, writeFile, mkdir } from "node:fs/promises";
import * as path from "node:path";
import { stringify as yamlStringify, parse as yamlParse } from "yaml";

import type {
	AgentDetailResponse,
	AgentFrontmatter,
	AgentInput,
	AgentSummary,
	ListAgentsResponse,
} from "@omp-deck/protocol";

import type { Config } from "./config.ts";
import { resolveSdkAgentDir } from "./sdk-agent-dir.ts";
import { logger } from "./log.ts";

const log = logger("agents");

/** The SDK's agent tree — skills and agents both live under it. Never the
 *  deck's docker-side hold. */
export function resolveAgentDirRoot(config: Config): string {
	return resolveSdkAgentDir();
}

/** Agent files are flat Markdown files in <agentDir>/agents/. */
export function resolveAgentDir(config: Config): string {
	return path.join(resolveAgentDirRoot(config), "agents");
}

const SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export function isValidAgentSlug(slug: string): boolean {
	return SLUG_RE.test(slug) && slug !== "." && slug !== ".." && !slug.includes("/") && !slug.includes("\\");
}

/** Encode an absolute file path into a URL-safe id. Reversible. */
function encodeId(p: string): string {
	return Buffer.from(p, "utf8").toString("base64url").replace(/=+$/, "");
}

function decodeId(id: string): string | undefined {
	try {
		const b64 = id.replace(/-/g, "+").replace(/_/g, "/");
		const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
		return Buffer.from(b64 + pad, "base64").toString("utf8");
	} catch {
		return undefined;
	}
}

function normalizeFrontmatter(raw: unknown, fileStem: string): AgentFrontmatter {
	const obj = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
	const out: AgentFrontmatter = {};
	if (typeof obj.name === "string" && obj.name.trim()) out.name = obj.name.trim();
	else out.name = fileStem;
	if (typeof obj.description === "string" && obj.description.trim()) out.description = obj.description.trim();
	if (Array.isArray(obj.tools)) {
		const cleaned = obj.tools.filter((t): t is string => typeof t === "string" && t.length > 0);
		if (cleaned.length > 0) out.tools = cleaned;
	}
	if (typeof obj.model === "string" && obj.model.trim()) out.model = obj.model.trim();
	if (typeof obj.thinkingLevel === "string" && obj.thinkingLevel.trim()) out.thinkingLevel = obj.thinkingLevel.trim();
	if (typeof obj.extends === "string" && obj.extends.trim()) out.extends = obj.extends.trim();
	if (typeof obj.permission === "string" && obj.permission.trim()) out.permission = obj.permission.trim();
	return out;
}

function splitFrontmatter(text: string): { frontmatter: unknown; body: string } {
	const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (!match || !match[1]) return { frontmatter: undefined, body: text };
	let frontmatter: unknown;
	try {
		frontmatter = yamlParse(match[1]);
	} catch (err) {
		log.warn("frontmatter parse failed", err);
		frontmatter = undefined;
	}
	return { frontmatter, body: match[2] ?? "" };
}

function stripFrontmatter(text: string): string {
	const match = text.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?([\s\S]*)$/);
	return match ? (match[1] ?? text) : text;
}

function buildAgentFile(frontmatter: AgentFrontmatter, body: string): string {
	const fmObj: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(frontmatter as Record<string, unknown>)) {
		if (v === undefined || v === "") continue;
		if (Array.isArray(v) && v.length === 0) continue;
		fmObj[k] = v;
	}
	const yamlBlock = yamlStringify(fmObj, { lineWidth: 0 }).trimEnd();
	return `---\n${yamlBlock}\n---\n\n${body.trim()}\n`;
}

export class AgentsService {
	constructor(private readonly config: Config) {}

	private agentDir(): string {
		return resolveAgentDir(this.config);
	}

	async listAgents(): Promise<ListAgentsResponse> {
		const root = this.agentDir();
		let entries: string[];
		try {
			entries = await readdir(root);
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "ENOENT") return { agents: [] };
			throw err;
		}
		const agents: AgentSummary[] = [];
		for (const entry of entries) {
			if (!entry.endsWith(".md")) continue;
			const filePath = path.join(root, entry);
			let statInfo;
			try {
				statInfo = await stat(filePath);
			} catch {
				continue;
			}
			if (!statInfo.isFile()) continue;
			const raw = await readFile(filePath, "utf8");
			const { frontmatter, body } = splitFrontmatter(raw);
			const stem = entry.replace(/\.md$/, "");
			const fm = normalizeFrontmatter(frontmatter, stem);
			agents.push({
				id: encodeId(filePath),
				name: fm.name ?? stem,
				fileName: entry,
				agentPath: filePath,
				frontmatter: fm,
				enabled: true,
			});
		}
		agents.sort((a, b) => a.name.localeCompare(b.name));
		return { agents };
	}

	async getAgentDetail(id: string): Promise<AgentDetailResponse | undefined> {
		const agentPath = decodeId(id);
		if (!agentPath) return undefined;
		const root = this.agentDir();
		const resolved = path.resolve(agentPath);
		if (!resolved.startsWith(path.resolve(root) + path.sep)) return undefined;
		const raw = await readFile(resolved, "utf8").catch(() => undefined);
		if (raw === undefined) return undefined;
		const { frontmatter } = splitFrontmatter(raw);
		const stem = path.basename(resolved).replace(/\.md$/, "");
		const fm = normalizeFrontmatter(frontmatter, stem);
		const summary: AgentSummary = {
			id: encodeId(resolved),
			name: fm.name ?? stem,
			fileName: path.basename(resolved),
			agentPath: resolved,
			frontmatter: fm,
			enabled: true,
		};
		return { ...summary, body: stripFrontmatter(raw) };
	}

	/**
	 * Create a new agent file. `name` becomes the filename; the frontmatter
	 * `name` is set to the same slug. Callers must validate the slug before
	 * invoking (routes validate); this method throws on invalid input.
	 */
	async createAgent(input: AgentInput): Promise<AgentDetailResponse> {
		if (!isValidAgentSlug(input.name)) {
			throw Object.assign(new Error("name must be 1-64 chars: letters, digits, '.', '_' or '-'"), { status: 400 });
		}
		const root = this.agentDir();
		await mkdir(root, { recursive: true });
		const filePath = path.join(root, `${input.name}.md`);
		try {
			await stat(filePath);
			throw Object.assign(new Error(`agent "${input.name}" already exists`), { status: 409 });
		} catch (err) {
			if ((err as { status?: number }).status === 409) throw err;
			if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
		}
		const body = (input.body ?? "").trim();
		if (!body && !input.description?.trim()) {
			throw Object.assign(new Error("agent needs either a description or a body"), { status: 400 });
		}
		const fm: AgentFrontmatter = {
			name: input.name,
			...(input.description?.trim() ? { description: input.description.trim() } : {}),
			...(Array.isArray(input.tools) && input.tools.length > 0 ? { tools: input.tools.filter(Boolean) } : {}),
			...(input.model?.trim() ? { model: input.model.trim() } : {}),
			...(input.thinkingLevel?.trim() ? { thinkingLevel: input.thinkingLevel.trim() } : {}),
		};
		await writeFile(filePath, buildAgentFile(fm, body), "utf8");
		const detail = await this.getAgentDetail(encodeId(filePath));
		if (!detail) throw new Error("wrote agent but failed to re-read it");
		return detail;
	}

	async updateAgent(id: string, patch: Partial<AgentInput>): Promise<AgentDetailResponse> {
		const agentPath = decodeId(id);
		if (!agentPath) throw Object.assign(new Error("invalid agent id"), { status: 400 });
		const root = this.agentDir();
		const resolved = path.resolve(agentPath);
		if (!resolved.startsWith(path.resolve(root) + path.sep)) {
			throw Object.assign(new Error("agent is outside the deck-managed agents directory"), { status: 400 });
		}
		let raw: string;
		try {
			raw = await readFile(resolved, "utf8");
		} catch {
			throw Object.assign(new Error("agent not found"), { status: 404 });
		}
		const { frontmatter } = splitFrontmatter(raw);
		const stem = path.basename(resolved).replace(/\.md$/, "");
		const current = normalizeFrontmatter(frontmatter, stem);
		const next: AgentFrontmatter = { ...current };
		if (patch.name !== undefined) {
			const namePatch = patch.name.trim();
			if (!namePatch) {
				throw Object.assign(new Error("agent name cannot be empty"), { status: 400 });
			}
			if (!isValidAgentSlug(namePatch)) {
				throw Object.assign(
					new Error(`invalid agent name "${namePatch}": must start with an alphanumeric and contain only [A-Za-z0-9._-], max 64 chars`),
					{ status: 400 },
				);
			}
			next.name = namePatch;
		}
		if (patch.description !== undefined) {
			const trimmed = patch.description?.trim();
			if (trimmed) next.description = trimmed;
			else delete next.description;
		}
		if (patch.tools !== undefined) {
			const filtered = patch.tools?.filter(Boolean) ?? [];
			if (filtered.length) next.tools = filtered;
			else delete next.tools;
		}
		if (patch.model !== undefined) {
			const trimmed = patch.model?.trim();
			if (trimmed) next.model = trimmed;
			else delete next.model;
		}
		if (patch.thinkingLevel !== undefined) {
			const trimmed = patch.thinkingLevel?.trim();
			if (trimmed) next.thinkingLevel = trimmed;
			else delete next.thinkingLevel;
		}
		const nextBody = (patch.body !== undefined ? patch.body : stripFrontmatter(raw)).trim();
		if (!nextBody && !next.description?.trim()) {
			throw Object.assign(new Error("agent needs either a description or a body"), { status: 400 });
		}
		// A valid, differently-named slug renames the file; never clobber an existing agent.
		const trimmedName = patch.name?.trim();
		const nextFilePath = trimmedName && trimmedName !== stem
			? path.join(root, `${trimmedName}.md`)
			: resolved;
		if (nextFilePath !== resolved) {
			const existing = await stat(nextFilePath).catch(() => null);
			if (existing) {
				throw Object.assign(new Error(`agent "${trimmedName}" already exists`), { status: 409 });
			}
		}
		await writeFile(nextFilePath, buildAgentFile(next, nextBody), "utf8");
		if (nextFilePath !== resolved) {
			// Renaming an agent file touches the FS at delete+create; make sure
			// the old file is gone so no duplicate persona is left behind.
			await rm(resolved, { force: true });
		}
		const detail = await this.getAgentDetail(encodeId(nextFilePath));
		if (!detail) throw new Error("updated agent but failed to re-read it");
		return detail;
	}

	async deleteAgent(id: string): Promise<void> {
		const agentPath = decodeId(id);
		if (!agentPath) throw Object.assign(new Error("invalid agent id"), { status: 400 });
		const root = this.agentDir();
		const resolved = path.resolve(agentPath);
		if (!resolved.startsWith(path.resolve(root) + path.sep)) {
			throw Object.assign(new Error("agent is outside the deck-managed agents directory"), { status: 400 });
		}
		if (path.extname(resolved) !== ".md") {
			throw Object.assign(new Error("agent file must be .md"), { status: 400 });
		}
		await rm(resolved, { force: true });
	}
}


export default AgentsService;
