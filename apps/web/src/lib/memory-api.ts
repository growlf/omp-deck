import type {
	MemoryFileResponse,
	MemorySaveResult,
	MemoryStatusResponse,
	MemoryPromoteRequest,
	MemoryPromoteResponse,
	MemorySearchResponse,
	MemoryTreeResponse,
} from "@omp-deck/protocol";

/** Shared client for the memory cockpit API. Throws on non-2xx with the server message. */
const BASE = "/api";

async function req<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(`${BASE}${path}`, {
		headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
		...init,
	});
	if (!res.ok) {
		const body = await res.text().catch(() => "");
		throw new Error(`${res.status} ${res.statusText}${body ? `: ${body.slice(0, 200)}` : ""}`);
	}
	return (await res.json()) as T;
}

function qs(params: Record<string, string | number | undefined>): string {
	const sp = new URLSearchParams();
	for (const [k, v] of Object.entries(params)) {
		if (v === undefined || v === "") continue;
		sp.set(k, String(v));
	}
	const s = sp.toString();
	return s ? `?${s}` : "";
}

export const memoryApi = {
	status(): Promise<MemoryStatusResponse> {
		return req<MemoryStatusResponse>("/memory/status");
	},
	init(): Promise<MemoryStatusResponse> {
		return req<MemoryStatusResponse>("/memory/init", { method: "POST" });
	},
	tree(path = ""): Promise<MemoryTreeResponse> {
		return req<MemoryTreeResponse>(`/memory/tree${qs({ path })}`);
	},
	file(path: string): Promise<MemoryFileResponse> {
		return req<MemoryFileResponse>(`/memory/file${qs({ path })}`);
	},
	put(path: string, content: string): Promise<MemorySaveResult> {
		return req<MemorySaveResult>(`/memory/file${qs({ path })}`, {
			method: "PUT",
			body: JSON.stringify({ content }),
		});
	},
	create(path: string, content: string): Promise<MemorySaveResult> {
		return req<MemorySaveResult>(`/memory/file${qs({ path })}`, {
			method: "POST",
			body: JSON.stringify({ content }),
		});
	},
	search(q: string, limit = 20): Promise<MemorySearchResponse> {
		return req<MemorySearchResponse>(`/memory/search${qs({ q, limit: String(limit) })}`);
	},
	promote(rel: string, dest?: string, slug?: string): Promise<MemoryPromoteResponse> {
		const body: MemoryPromoteRequest = { path: rel };
		if (dest !== undefined) body.dest = dest;
		if (slug !== undefined) body.slug = slug;
		return req<MemoryPromoteResponse>("/memory/promote", {
			method: "POST",
			body: JSON.stringify(body),
		});
	},
};

export type {
	MemoryFileResponse,
	MemorySaveResult,
	MemoryStatusResponse,
	MemoryTreeResponse,
	MemorySearchResponse,
	MemoryPromoteResponse,
	MemoryPromoteRequest,
};
