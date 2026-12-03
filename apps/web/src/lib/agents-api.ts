import type {
	AgentDetailResponse,
	AgentInput,
	CapabilityWriteResult,
	ListAgentsResponse,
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

export const agentsApi = {
	list(): Promise<ListAgentsResponse> {
		return req<ListAgentsResponse>("/agents");
	},
	detail(id: string): Promise<AgentDetailResponse> {
		// `id` is server-issued (base64url of the absolute .md path). Clients
		// pass it back opaquely; the server validates that the decoded path
		// lives under the agents dir before reading.
		return req<AgentDetailResponse>(`/agents/${encodeURIComponent(id)}`);
	},
	async create(input: AgentInput): Promise<AgentDetailResponse> {
		const r = await req<CapabilityWriteResult>("/agents", {
			method: "POST",
			body: JSON.stringify(input),
		});
		return r.item as AgentDetailResponse;
	},
	async update(id: string, patch: Partial<AgentInput>): Promise<AgentDetailResponse> {
		const r = await req<CapabilityWriteResult>(`/agents/${encodeURIComponent(id)}`, {
			method: "PUT",
			body: JSON.stringify(patch),
		});
		return r.item as AgentDetailResponse;
	},
	delete(id: string): Promise<{ ok: true }> {
		return req<{ ok: true }>(`/agents/${encodeURIComponent(id)}`, { method: "DELETE" });
	},
};
