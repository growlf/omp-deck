/**
 * Plan-flow persistence — SQLite (apps/server/src/db/migrations/005-plan-flows.sql).
 *
 * Pure data access; all state-machine decisions live in plan-flow-orchestrator.ts.
 * Mirrors the columns of the 005-plan-flows.sql migration: plan_flows,
 * plan_flow_submissions, plan_flow_checkpoints. Rows carry JSON-serialized
 * pros/cons/risks/tests payloads for the review phase.
 */

import type {
	AddPlanFlowCheckpointRequest,
	CreatePlanFlowRequest,
	PlanFlow,
	PlanFlowCheckpoint,
	PlanFlowPhase,
	PlanFlowStatus,
	PlanFlowSubmission,
	StartPlanFlowPairRequest,
} from "@omp-deck/protocol";
import { getDb, id, nowIso } from "./index.ts";

const STATUSES: ReadonlySet<PlanFlowStatus> = new Set([
	"options",
	"consensus",
	"awaiting-approval",
	"approved",
	"executing",
	"done",
	"rejected",
]);
const SUBMISSION_PHASES: ReadonlySet<PlanFlowPhase> = new Set(["review", "consensus"]);
const CHECKPOINT_KINDS: ReadonlySet<PlanFlowCheckpoint["kind"]> = new Set([
	"on-track",
	"documented",
	"tests-written",
	"tests-run",
	"guide",
]);

function rowToFlow(row: Record<string, unknown>): PlanFlow {
	return {
		id: String(row.id),
		title: String(row.title),
		basePrompt: String(row.base_prompt ?? ""),
		status: row.status as PlanFlowStatus,
		optionCount: Number(row.option_count ?? 0),
		majorityOption: row.majority_option == null ? undefined : String(row.majority_option),
		workOwner: row.work_owner == null ? undefined : String(row.work_owner),
		watcherOwner: row.watcher_owner == null ? undefined : String(row.watcher_owner),
		rejectionReason: row.rejection_reason == null ? undefined : String(row.rejection_reason),
		createdAt: String(row.created_at),
		updatedAt: String(row.updated_at),
	};
}

function rowToSubmission(row: Record<string, unknown>): PlanFlowSubmission {
	let parsed: Record<string, unknown> = {};
	try {
		parsed = JSON.parse(String(row.output_json ?? "{}")) as Record<string, unknown>;
	} catch {
		parsed = {};
	}
	const lens = String(row.lens ?? "");
	const phase = String(row.phase ?? "review") as PlanFlowPhase;
	return {
		id: String(row.id),
		flowId: String(row.flow_id),
		phase,
		lens,
		option: typeof parsed.option === "string" ? parsed.option : undefined,
		selectedOption: typeof parsed.selectedOption === "string" ? parsed.selectedOption : undefined,
		summary: typeof parsed.summary === "string" ? parsed.summary : "",
		confidence: typeof parsed.confidence === "string" ? parsed.confidence : undefined,
		pros: Array.isArray(parsed.pros) ? parsed.pros.map(String) : undefined,
		cons: Array.isArray(parsed.cons) ? parsed.cons.map(String) : undefined,
		risks: Array.isArray(parsed.risks) ? parsed.risks.map(String) : undefined,
		tests: Array.isArray(parsed.tests) ? parsed.tests.map(String) : undefined,
		createdAt: String(row.created_at),
	};
}

function rowToCheckpoint(row: Record<string, unknown>): PlanFlowCheckpoint {
	return {
		id: String(row.id),
		flowId: String(row.flow_id),
		by: String(row.by) === "watcher" ? "watcher" : "work",
		kind: String(row.kind) as PlanFlowCheckpoint["kind"],
		detail: String(row.detail ?? ""),
		createdAt: String(row.created_at),
	};
}

export function createPlanFlow(input: CreatePlanFlowRequest): PlanFlow {
	if (!input.title || typeof input.title !== "string") throw new Error("title required");
	const db = getDb();
	const ts = nowIso();
	const flowId = id();
	db.prepare(
		"INSERT INTO plan_flows (id, title, base_prompt, status, option_count, majority_option, work_owner, watcher_owner, rejection_reason, created_at, updated_at) VALUES (?, ?, ?, ?, 0, NULL, NULL, NULL, NULL, ?, ?)",
	).run(
		flowId,
		input.title,
		input.basePrompt ?? "",
		"options",
		ts,
		ts,
	);
	return getPlanFlow(flowId) as PlanFlow;
}

export function listPlanFlows(): PlanFlow[] {
	const db = getDb();
	const rows = db.prepare("SELECT * FROM plan_flows ORDER BY created_at DESC").all() as Record<string, unknown>[];
	return rows.map(rowToFlow);
}

export function getPlanFlow(flowId: string): PlanFlow | null {
	const db = getDb();
	const row = db.prepare("SELECT * FROM plan_flows WHERE id = ?").get(flowId) as Record<string, unknown> | undefined;
	return row ? rowToFlow(row) : null;
}

export function updatePlanFlow(
	flowId: string,
	patch: Partial<{
		title: string;
		basePrompt: string;
		status: PlanFlowStatus;
		optionCount: number;
		majorityOption: string | null;
		workOwner: string | null;
		watcherOwner: string | null;
		rejectionReason: string | null;
	}>,
): PlanFlow | null {
	const db = getDb();
	const existing = getPlanFlow(flowId);
	if (!existing) return null;
	const values: string[] = [];
	const params: Array<string | number | null> = [];
	if (patch.title !== undefined) { values.push("title = ?"); params.push(patch.title); }
	if (patch.basePrompt !== undefined) { values.push("base_prompt = ?"); params.push(patch.basePrompt); }
	if (patch.status !== undefined) {
		if (!STATUSES.has(patch.status)) throw new Error(`invalid status ${patch.status}`);
		values.push("status = ?"); params.push(patch.status);
	}
	if (patch.optionCount !== undefined) { values.push("option_count = ?"); params.push(patch.optionCount); }
	if (patch.majorityOption !== undefined) { values.push("majority_option = ?"); params.push(patch.majorityOption ?? null); }
	if (patch.workOwner !== undefined) { values.push("work_owner = ?"); params.push(patch.workOwner ?? null); }
	if (patch.watcherOwner !== undefined) { values.push("watcher_owner = ?"); params.push(patch.watcherOwner ?? null); }
	if (patch.rejectionReason !== undefined) { values.push("rejection_reason = ?"); params.push(patch.rejectionReason ?? null); }
	if (values.length === 0) return existing;
	values.push("updated_at = ?");
	params.push(nowIso());
	params.push(flowId);
	db.prepare(`UPDATE plan_flows SET ${values.join(", ")} WHERE id = ?`).run(...params);
	return getPlanFlow(flowId);
}

export function listSubmissions(flowId: string, phase?: PlanFlowPhase): PlanFlowSubmission[] {
	const db = getDb();
	if (phase) {
		const rows = db.prepare("SELECT * FROM plan_flow_submissions WHERE flow_id = ? AND phase = ? ORDER BY created_at ASC").all(flowId, phase) as Record<string, unknown>[];
		return rows.map(rowToSubmission);
	}
	const rows = db.prepare("SELECT * FROM plan_flow_submissions WHERE flow_id = ? ORDER BY created_at ASC").all(flowId) as Record<string, unknown>[];
	return rows.map(rowToSubmission);
}

export function insertSubmission(flowId: string, phase: PlanFlowPhase, payload: { lens: string; option?: string; selectedOption?: string; summary: string; confidence?: string; pros?: string[]; cons?: string[]; risks?: string[]; tests?: string[] }): PlanFlowSubmission {
	if (!SUBMISSION_PHASES.has(phase)) throw new Error(`invalid phase ${phase}`);
	const db = getDb();
	const ts = nowIso();
	const sid = id();
	const rawPayload = JSON.stringify({
		option: payload.option,
		selectedOption: payload.selectedOption,
		summary: payload.summary,
		confidence: payload.confidence,
		pros: payload.pros ?? [],
		cons: payload.cons ?? [],
		risks: payload.risks ?? [],
		tests: payload.tests ?? [],
	});
	db.prepare(
		"INSERT INTO plan_flow_submissions (id, flow_id, phase, lens, output_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
	).run(sid, flowId, phase, payload.lens, rawPayload, ts);
	const row = db.prepare("SELECT * FROM plan_flow_submissions WHERE id = ?").get(sid) as Record<string, unknown>;
	return rowToSubmission(row);
}

export function listCheckpoints(flowId: string): PlanFlowCheckpoint[] {
	const db = getDb();
	const rows = db.prepare("SELECT * FROM plan_flow_checkpoints WHERE flow_id = ? ORDER BY created_at ASC").all(flowId) as Record<string, unknown>[];
	return rows.map(rowToCheckpoint);
}

export function insertCheckpoint(flowId: string, body: AddPlanFlowCheckpointRequest): PlanFlowCheckpoint {
	if (!CHECKPOINT_KINDS.has(body.kind)) throw new Error(`invalid checkpoint kind ${body.kind}`);
	if (body.by !== "work" && body.by !== "watcher") throw new Error(`invalid checkpoint by ${body.by}`);
	const db = getDb();
	const ts = nowIso();
	const cid = id();
	db.prepare(
		"INSERT INTO plan_flow_checkpoints (id, flow_id, by, kind, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)",
	).run(cid, flowId, body.by, body.kind, body.detail ?? "", ts);
	const row = db.prepare("SELECT * FROM plan_flow_checkpoints WHERE id = ?").get(cid) as Record<string, unknown>;
	return rowToCheckpoint(row);
}

export function deletePlanFlow(flowId: string): boolean {
	const db = getDb();
	const result = db.prepare("DELETE FROM plan_flows WHERE id = ?").run(flowId);
	return (result.changes ?? 0) > 0;
}

export function markPairOwnership(flowId: string, pair: StartPlanFlowPairRequest): PlanFlow | null {
	if (!pair.work.name || !pair.watcher.name) throw new Error("work and watcher names required");
	const flow = getPlanFlow(flowId);
	if (!flow) return null;
	return updatePlanFlow(flowId, {
		workOwner: pair.work.name,
		watcherOwner: pair.watcher.name,
		status: "executing",
	});
}
