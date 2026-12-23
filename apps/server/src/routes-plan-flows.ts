/**
 * Plan-flow routes — options → consensus → approved → executing → done/rejected.
 *
 * Endpoints:
 *   GET    /plan-flows                  — list flows (newest first), with option counts
 *   POST   /plan-flows                  — create a flow (status: options)
 *   GET    /plan-flows/:id              — flow + collated options + submissions + checkpoints + majority/validity
 *   DELETE /plan-flows/:id              — delete a flow (refused in executing/done/rejected)
 *   POST   /plan-flows/:id/review       — record one reviewer submission (options phase)
 *   POST   /plan-flows/:id/consensus    — record one consensus pick; move to awaiting-approval
 *   POST   /plan-flows/:id/approve      — owner approval (awaiting-approval → approved), requires valid consensus
 *   POST   /plan-flows/:id/reject       — owner rejection (awaiting-approval → rejected)
 *   POST   /plan-flows/:id/pair         — start pair execution (approved → executing)
 *   POST   /plan-flows/:id/checkpoint   — record a work/watcher checkpoint (executing only)
 *   POST   /plan-flows/:id/done         — mark execution complete (executing → done)
 *
 * State-machine rules live in plan-flow-orchestrator (pure); persistence in
 * db/plan-flows (pure); this file is wiring + validation + broadcast.
 */

import { Hono } from "hono";
import type { PlanFlowStatus } from "@omp-deck/protocol";
import { logger } from "./log.ts";
import { broadcastBus } from "./broadcast-bus.ts";
import {
	collateOptions,
	majorityConsensus,
	validateReviewInput,
	validateConsensusInput,
	canSubmitSubmission,
	duplicateLensError,
	REVIEW_WAVE,
	CONSENSUS_WAVE,
} from "./plan-flow-orchestrator.ts";
import {
	createPlanFlow,
	listPlanFlows,
	getPlanFlow,
	updatePlanFlow,
	listSubmissions,
	insertSubmission,
	listCheckpoints,
	insertCheckpoint,
	deletePlanFlow,
	markPairOwnership,
} from "./db/plan-flows.ts";

const log = logger("routes:plan-flows");

/** Statuses where a flow cannot be deleted (execution/terminal). */
const DELETE_REFUSAL_STATUSES = new Set<PlanFlowStatus>(["executing", "done", "rejected"]);

function notifyPlanFlowChanged(flowId: string, status: PlanFlowStatus): void {
	broadcastBus.broadcast({ type: "plan_flow_updated", flowId, status });
}

function detailFor(flowId: string) {
	const flow = getPlanFlow(flowId);
	if (!flow) return null;
	const reviewSubs = listSubmissions(flowId, "review");
	const consensusSubs = listSubmissions(flowId, "consensus");
	const checkpoints = listCheckpoints(flowId);
	const options = collateOptions(reviewSubs.map((s) => ({ lens: s.lens, option: s.option ?? "", summary: s.summary })));
	const consensus = majorityConsensus(
		consensusSubs.map((s) => ({ selectedOption: s.selectedOption ?? "", lens: s.lens })),
		options,
	);
	return {
		flow: { ...flow, optionCount: options.length },
		options,
		submissions: [...reviewSubs, ...consensusSubs],
		checkpoints,
		consensusValid: consensus.valid,
		majorityOption: consensus.winner?.title ?? null,
	};
}

function refreshDerived(flowId: string): void {
	const detail = detailFor(flowId);
	if (detail) {
		updatePlanFlow(flowId, { optionCount: detail.options.length, majorityOption: detail.majorityOption ?? null });
	}
}

async function parseJson(c: { req: { json: () => Promise<unknown> } }): Promise<Record<string, unknown> | null> {
	try {
		return (await c.req.json()) as Record<string, unknown>;
	} catch {
		return null;
	}
}

export function buildPlanFlowsRouter(): Hono {
	const app = new Hono();

	app.get("/plan-flows", (c) => {
		const flows = listPlanFlows().map((f) => {
			const options = collateOptions(listSubmissions(f.id, "review").map((s) => ({ lens: s.lens, option: s.option ?? "", summary: s.summary })));
			return { ...f, optionCount: options.length };
		});
		return c.json({ flows });
	});

	app.post("/plan-flows", async (c) => {
		const body = await parseJson(c);
		if (!body) return c.json({ error: "invalid json" }, 400);
		if (typeof body.title !== "string" || !body.title.trim()) {
			return c.json({ error: "title required" }, 400);
		}
		let flow;
		try {
			flow = createPlanFlow({ title: body.title.trim(), basePrompt: typeof body.basePrompt === "string" ? body.basePrompt : undefined });
		} catch (err) {
			return c.json({ error: String(err) }, 400);
		}
		notifyPlanFlowChanged(flow.id, flow.status);
		return c.json({ flow }, 201);
	});

	app.get("/plan-flows/:id", (c) => {
		const flow = getPlanFlow(c.req.param("id")!);
		if (!flow) return c.json({ error: "not found" }, 404);
		const detail = detailFor(flow.id);
		if (!detail) return c.json({ error: "not found" }, 404);
		return c.json(detail);
	});

	app.delete("/plan-flows/:id", (c) => {
		const id = c.req.param("id")!;
		const flow = getPlanFlow(id);
		if (!flow) return c.json({ error: "not found" }, 404);
		if (DELETE_REFUSAL_STATUSES.has(flow.status)) {
			return c.json({ error: "cannot delete a flow in a terminal/executing state" }, 409);
		}
		deletePlanFlow(id);
		notifyPlanFlowChanged(id, flow.status);
		return c.json({ ok: true });
	});

	app.post("/plan-flows/:id/review", async (c) => {
		const id = c.req.param("id")!;
		const flow = getPlanFlow(id);
		if (!flow) return c.json({ error: "not found" }, 404);
		const raw = await parseJson(c);
		if (!raw) return c.json({ error: "invalid json" }, 400);
		const { ok, value, errors } = (() => { const r = validateReviewInput(raw); return r.ok ? { ok: true as const, value: r.value, errors: [] as string[] } : { ok: false as const, value: undefined, errors: r.errors }; })();
		if (!ok) return c.json({ error: errors.join("; ") }, 400);
		const existing = listSubmissions(id, "review");
		const dup = duplicateLensError(existing, "review", value.lens);
		if (dup) return c.json({ error: dup }, 409);
		const cap = canSubmitSubmission(flow.status, existing, "review");
		if (!cap.ok) return c.json({ error: cap.error }, 409);
		const submission = insertSubmission(id, "review", {
			lens: value.lens,
			option: value.option,
			summary: value.summary,
			confidence: value.confidence,
			pros: value.pros,
			cons: value.cons,
			risks: value.risks,
			tests: value.tests,
		});
		const wave = listSubmissions(id, "review");
		refreshDerived(id);
		if (wave.length >= REVIEW_WAVE) {
			updatePlanFlow(id, { status: "consensus" });
			notifyPlanFlowChanged(id, "consensus");
		} else {
			notifyPlanFlowChanged(id, "options");
		}
		return c.json({ submission }, 201);
	});

	app.post("/plan-flows/:id/consensus", async (c) => {
		const id = c.req.param("id")!;
		const flow = getPlanFlow(id);
		if (!flow) return c.json({ error: "not found" }, 404);
		const raw = await parseJson(c);
		if (!raw) return c.json({ error: "invalid json" }, 400);
		const result = validateConsensusInput(raw);
		if (!result.ok) return c.json({ error: result.errors.join("; ") }, 400);
		const value = result.value;
		// selectedOption must be one of the collated review options.
		const reviewSubs = listSubmissions(id, "review");
		const options = collateOptions(reviewSubs.map((s) => ({ lens: s.lens, option: s.option ?? "", summary: s.summary })));
		const pick = options.find((o) => o.title.trim().toLowerCase() === value.selectedOption.trim().toLowerCase());
		if (!pick) return c.json({ error: `selectedOption '${value.selectedOption}' is not among the collated review options` }, 400);
		const existing = listSubmissions(id, "consensus");
		const dup = duplicateLensError(existing, "consensus", value.lens);
		if (dup) return c.json({ error: dup }, 409);
		const cap = canSubmitSubmission(flow.status, existing, "consensus");
		if (!cap.ok) return c.json({ error: cap.error }, 409);
		const submission = insertSubmission(id, "consensus", {
			lens: value.lens,
			selectedOption: pick.title,
			summary: value.summary,
			confidence: value.confidence,
		});
		const wave = listSubmissions(id, "consensus");
		refreshDerived(id);
		if (wave.length >= CONSENSUS_WAVE) {
			updatePlanFlow(id, { status: "awaiting-approval" });
			notifyPlanFlowChanged(id, "awaiting-approval");
		} else {
			notifyPlanFlowChanged(id, "consensus");
		}
		return c.json({ submission }, 201);
	});

	app.post("/plan-flows/:id/approve", (c) => {
		const id = c.req.param("id")!;
		const flow = getPlanFlow(id);
		if (!flow) return c.json({ error: "not found" }, 404);
		if (flow.status !== "awaiting-approval") {
			return c.json({ error: `approval only allowed while status is 'awaiting-approval' (got '${flow.status}')` }, 409);
		}
		const detail = detailFor(id);
		if (!detail || !detail.consensusValid) {
			return c.json({ error: "consensus is not valid — cannot approve (strict majority winner required)" }, 400);
		}
		if (flow.majorityOption == null) {
			return c.json({ error: "consensus is not valid — cannot approve (no majority winner recorded)" }, 400);
		}
		updatePlanFlow(id, { status: "approved" });
		notifyPlanFlowChanged(id, "approved");
		return c.json({ ok: true, flow: getPlanFlow(id) });
	});

	app.post("/plan-flows/:id/reject", async (c) => {
		const id = c.req.param("id")!;
		const flow = getPlanFlow(id);
		if (!flow) return c.json({ error: "not found" }, 404);
		if (flow.status !== "awaiting-approval" && flow.status !== "options" && flow.status !== "consensus" && flow.status !== "approved" && flow.status !== "executing") {
			return c.json({ error: `rejection only allowed while status is 'awaiting-approval'/'options'/'consensus'/'approved'/'executing' (got '${flow.status}')` }, 409);
		}
		let body: { reason?: string } = {};
		try {
			body = ((await c.req.json()) as typeof body) ?? {};
		} catch {
			// no body is fine — rejection without a reason is valid
		}
		updatePlanFlow(id, { status: "rejected", rejectionReason: body.reason ?? null });
		notifyPlanFlowChanged(id, "rejected");
		return c.json({ ok: true, flow: getPlanFlow(id) });
	});

	app.post("/plan-flows/:id/pair", async (c) => {
		const id = c.req.param("id")!;
		const flow = getPlanFlow(id);
		if (!flow) return c.json({ error: "not found" }, 404);
		if (flow.status !== "approved") {
			return c.json({ error: `pair execution only allowed while status is 'approved' (got '${flow.status}')` }, 409);
		}
		const raw = await parseJson(c);
		if (!raw) return c.json({ error: "invalid json" }, 400);
		const work = raw.work as { name?: string; notes?: string } | undefined;
		const watcher = raw.watcher as { name?: string; notes?: string } | undefined;
		if (typeof work?.name !== "string" || !work.name.trim()) {
			return c.json({ error: "work.name required" }, 400);
		}
		if (typeof watcher?.name !== "string" || !watcher.name.trim()) {
			return c.json({ error: "watcher.name required" }, 400);
		}
		try {
			markPairOwnership(id, {
				work: { name: work.name.trim(), notes: typeof work.notes === "string" ? work.notes : undefined },
				watcher: { name: watcher.name.trim(), notes: typeof watcher.notes === "string" ? watcher.notes : undefined },
			});
		} catch (err) {
			return c.json({ error: String(err) }, 400);
		}
		notifyPlanFlowChanged(id, "executing");
		return c.json({ ok: true, flow: getPlanFlow(id) });
	});

	app.post("/plan-flows/:id/checkpoint", async (c) => {
		const id = c.req.param("id")!;
		const flow = getPlanFlow(id);
		if (!flow) return c.json({ error: "not found" }, 404);
		if (flow.status !== "executing") {
			return c.json({ error: `checkpoints only allowed while status is 'executing' (got '${flow.status}')` }, 409);
		}
		const raw = await parseJson(c);
		if (!raw) return c.json({ error: "invalid json" }, 400);
		if (raw.by !== "work" && raw.by !== "watcher") {
			return c.json({ error: "by must be 'work' or 'watcher'" }, 400);
		}
		const legalKinds = new Set(["on-track", "documented", "tests-written", "tests-run", "guide"]);
		if (typeof raw.kind !== "string" || !legalKinds.has(raw.kind)) {
			return c.json({ error: "kind must be one of on-track|documented|tests-written|tests-run|guide" }, 400);
		}
		const checkpoint = insertCheckpoint(id, {
			by: raw.by,
			kind: raw.kind as Parameters<typeof insertCheckpoint>[1]["kind"],
			detail: typeof raw.detail === "string" ? raw.detail : undefined,
		});
		notifyPlanFlowChanged(id, flow.status);
		return c.json({ checkpoint }, 201);
	});

	app.post("/plan-flows/:id/done", (c) => {
		const id = c.req.param("id")!;
		const flow = getPlanFlow(id);
		if (!flow) return c.json({ error: "not found" }, 404);
		if (flow.status !== "executing") {
			return c.json({ error: `done only allowed while status is 'executing' (got '${flow.status}')` }, 409);
		}
		updatePlanFlow(id, { status: "done" });
		notifyPlanFlowChanged(id, "done");
		return c.json({ ok: true, flow: getPlanFlow(id) });
	});

	return app;
}
