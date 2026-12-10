import type { RoadmapResponse } from "@omp-deck/protocol";

/** Shared client for the read-only roadmap view. Throws on non-2xx with the server message. */
const BASE = "/api";

async function req<T>(path: string): Promise<T> {
	const res = await fetch(`${BASE}${path}`, {
		headers: { "Content-Type": "application/json" },
	});
	if (!res.ok) {
		const body = await res.text().catch(() => "");
		throw new Error(`${res.status} ${res.statusText}${body ? `: ${body.slice(0, 200)}` : ""}`);
	}
	return (await res.json()) as T;
}

export const roadmapApi = {
	get(): Promise<RoadmapResponse> {
		return req<RoadmapResponse>("/roadmap");
	},
};

export type { RoadmapResponse };
