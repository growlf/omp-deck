import type {
	CapabilityWriteResult,
	ListSkillsResponse,
	SkillDetailResponse,
	SkillInput,
} from "@omp-deck/protocol";

const BASE = "/api";

async function req<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(`${BASE}${path}`, {
		...init,
		headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
	});
	if (!res.ok) {
		const body = await res.text().catch(() => "");
		throw new Error(`HTTP ${res.status} ${path}: ${body}`);
	}
	return (await res.json()) as T;
}

function withCwd(path: string, cwd: string | undefined): string {
	if (!cwd) return path;
	const sep = path.includes("?") ? "&" : "?";
	return `${path}${sep}cwd=${encodeURIComponent(cwd)}`;
}

export const skillsApi = {
	list(cwd?: string): Promise<ListSkillsResponse> {
		return req<ListSkillsResponse>(withCwd("/skills", cwd));
	},
	detail(id: string, cwd?: string): Promise<SkillDetailResponse> {
		// `id` is server-issued (base64url of the SKILL.md path). Clients
		// pass it back opaquely; the server validates that the decoded path
		// was actually returned by loadCapability before reading.
		return req<SkillDetailResponse>(withCwd(`/skills/${encodeURIComponent(id)}`, cwd));
	},
	async create(input: SkillInput): Promise<SkillDetailResponse> {
		const r = await req<CapabilityWriteResult>("/skills", {
			method: "POST",
			body: JSON.stringify(input),
		});
		return r.item as SkillDetailResponse;
	},
	async update(id: string, patch: Partial<SkillInput>): Promise<SkillDetailResponse> {
		const r = await req<CapabilityWriteResult>(`/skills/${encodeURIComponent(id)}`, {
			method: "PUT",
			body: JSON.stringify(patch),
		});
		return r.item as SkillDetailResponse;
	},
	delete(id: string): Promise<{ ok: true }> {
		return req<{ ok: true }>(`/skills/${encodeURIComponent(id)}`, { method: "DELETE" });
	},
};
