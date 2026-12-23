import type {
	AddPlanFlowCheckpointRequest,
	CreatePlanFlowRequest,
	PlanFlow,
	PlanFlowDetail,
	PlanFlowListResponse,
	RejectPlanFlowRequest,
	StartPlanFlowPairRequest,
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

export const planFlowsApi = {
	list(): Promise<PlanFlowListResponse> {
		return req<PlanFlowListResponse>("/plan-flows");
	},
	get(id: string): Promise<PlanFlowDetail> {
		return req<PlanFlowDetail>(`/plan-flows/${encodeURIComponent(id)}`);
	},
	create(body: CreatePlanFlowRequest): Promise<PlanFlow> {
		// POST /plan-flows returns 201 with { flow } — NOT the detail shape.
		return req<{ flow: PlanFlow }>("/plan-flows", {
			method: "POST",
			body: JSON.stringify(body),
		}).then((r) => r.flow);
	},
	remove(id: string): Promise<{ ok: boolean }> {
		return req(`/plan-flows/${encodeURIComponent(id)}`, { method: "DELETE" });
	},
	reject(id: string, body: RejectPlanFlowRequest = {}): Promise<PlanFlowDetail> {
		return req<PlanFlowDetail>(`/plan-flows/${encodeURIComponent(id)}/reject`, {
			method: "POST",
			body: JSON.stringify(body),
		});
	},
	approve(id: string): Promise<PlanFlowDetail> {
		return req<PlanFlowDetail>(`/plan-flows/${encodeURIComponent(id)}/approve`, {
			method: "POST",
		});
	},
	startPair(id: string, body: StartPlanFlowPairRequest): Promise<PlanFlowDetail> {
		return req<PlanFlowDetail>(`/plan-flows/${encodeURIComponent(id)}/pair`, {
			method: "POST",
			body: JSON.stringify(body),
		});
	},
	addCheckpoint(id: string, body: AddPlanFlowCheckpointRequest): Promise<PlanFlowDetail> {
		return req<PlanFlowDetail>(`/plan-flows/${encodeURIComponent(id)}/checkpoint`, {
			method: "POST",
			body: JSON.stringify(body),
		});
	},
	done(id: string): Promise<PlanFlowDetail> {
		return req<PlanFlowDetail>(`/plan-flows/${encodeURIComponent(id)}/done`, {
			method: "POST",
		});
	},
};
