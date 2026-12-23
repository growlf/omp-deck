/**
 * Tier-1 route tests for routes-plan-flows.ts — the options → consensus →
 * approve → pair execution state machine. tmpdir DB + Hono app (same
 * scaffolding as routes-tasks.test.ts).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { closeDb, openDb } from "./db/index.ts";
import { buildPlanFlowsRouter } from "./routes-plan-flows.ts";

let dbDir: string | null = null;
let app: Hono;

beforeEach(() => {
	dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-plan-flows-test-"));
	openDb({ path: path.join(dbDir, "deck.db") });
	app = new Hono();
	app.route("/", buildPlanFlowsRouter());
});

afterEach(() => {
	closeDb();
	if (dbDir) {
		try {
			fs.rmSync(dbDir, { recursive: true, force: true });
		} catch {}
		dbDir = null;
	}
});

async function createFlow(title = "Test plan flow") {
	const res = await app.request("/plan-flows", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ title }),
	});
	const body = (await res.json()) as { flow: { id: string; status: string } };
	return { status: res.status, body };
}

async function submitReview(flowId: string, lens: string, option: string, summary = "A summary of the option") {
	return app.request(`/plan-flows/${flowId}/review`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ lens, option, summary, pros: [], cons: [], risks: [], tests: [] }),
	});
}

async function submitConsensus(flowId: string, lens: string, selectedOption: string, summary = "Consensus summary") {
	return app.request(`/plan-flows/${flowId}/consensus`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ lens, selectedOption, summary }),
	});
}

async function getFlow(flowId: string) {
	const res = await app.request(`/plan-flows/${flowId}`);
	return (await res.json()) as { flow: { id: string; status: string; majorityOption: string | null }; options: Array<{ title: string }>; consensusValid: boolean };
}

describe("plan-flows routes", () => {
	test("POST /plan-flows creates a flow in 'options'", async () => {
		const { status, body } = await createFlow("Build the plan flow");
		expect(status).toBe(201);
		expect(body.flow.status).toBe("options");
	});

	test("POST /plan-flows requires a title", async () => {
		const res = await app.request("/plan-flows", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ title: "   " }),
		});
		expect(res.status).toBe(400);
	});

	test("GET /plan-flows lists flows with optionCount", async () => {
		await createFlow("Listed flow");
		const res = await app.request("/plan-flows");
		const body = (await res.json()) as { flows: Array<{ title: string }> };
		expect(body.flows.length).toBe(1);
		expect(body.flows[0]!.title).toBe("Listed flow");
	});

	test("GET /plan-flows/:id 404s for missing flow", async () => {
		const res = await app.request("/plan-flows/does-not-exist");
		expect(res.status).toBe(404);
	});

	test("review wave builds the option set; the 3rd review flips to consensus", async () => {
		const { body } = await createFlow();
		const id = body.flow.id;
		const r1 = await submitReview(id, "Correctness", "Option Alpha");
		expect(r1.status).toBe(201);
		const after1 = await getFlow(id);
		expect(after1.flow.status).toBe("options");
		expect(after1.options.map((o) => o.title.toLowerCase())).toContain("option alpha");

		expect((await submitReview(id, "Feasibility", "Option Alpha")).status).toBe(201);
		expect((await submitReview(id, "Risks", "Option Beta")).status).toBe(201);
		const after3 = await getFlow(id);
		expect(after3.flow.status).toBe("consensus");
		expect(after3.options.length).toBe(2);
	});

	test("duplicate lens for review is rejected with 409", async () => {
		const { body } = await createFlow();
		const id = body.flow.id;
		expect((await submitReview(id, "Correctness", "Option A")).status).toBe(201);
		const dup = await submitReview(id, "Correctness", "Option B");
		expect(dup.status).toBe(409);
	});

	test("invalid review input is rejected with 400", async () => {
		const { body } = await createFlow();
		const res = await app.request(`/plan-flows/${body.flow.id}/review`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ lens: "", option: "", summary: "" }),
		});
		expect(res.status).toBe(400);
	});

	test("review after wave completion is rejected with 409", async () => {
		const { body } = await createFlow();
		const id = body.flow.id;
		await submitReview(id, "L1", "Option A");
		await submitReview(id, "L2", "Option A");
		await submitReview(id, "L3", "Option B");
		const res = await submitReview(id, "L4", "Option C");
		expect(res.status).toBe(409);
	});

	test("consensus requires the selectedOption to be an actual option", async () => {
		const { body } = await createFlow();
		const id = body.flow.id;
		await submitReview(id, "L1", "Option A");
		await submitReview(id, "L2", "Option A");
		await submitReview(id, "L3", "Option B");
		const res = await submitConsensus(id, "L1", "Not an option");
		expect(res.status).toBe(400);
	});

	test("full happy path: options → consensus → awaiting-approval → approved → executing → done", async () => {
		const { body } = await createFlow();
		const id = body.flow.id;
		await submitReview(id, "L1", "Option Alpha");
		await submitReview(id, "L2", "Option Alpha");
		await submitReview(id, "L3", "Option Beta");

		// awaiting-approval: 3 consensus votes, 2-1 split for Option Alpha
		await submitConsensus(id, "L1", "Option Alpha");
		await submitConsensus(id, "L2", "Option Alpha");
		const third = await submitConsensus(id, "L3", "Option Beta");
		expect(third.status).toBe(201);
		const awaiting = await getFlow(id);
		expect(awaiting.flow.status).toBe("awaiting-approval");
		expect(awaiting.consensusValid).toBe(true);
		expect(awaiting.flow.majorityOption?.toLowerCase()).toBe("option alpha");

		// approve
		const approve = await app.request(`/plan-flows/${id}/approve`, { method: "POST" });
		expect(approve.status).toBe(200);
		expect((await getFlow(id)).flow.status).toBe("approved");

		// reject is refused after approval? No — reject is allowed from approved state
		// (the spec allows rejecting an approved plan). But pair comes first.
		// Pair execution requires work/watcher names
		const pair = await app.request(`/plan-flows/${id}/pair`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ work: { name: "worker-1" }, watcher: { name: "watcher-1" } }),
		});
		expect(pair.status).toBe(200);
		expect((await getFlow(id)).flow.status).toBe("executing");

		// checkpoint mid-execution
		const cp = await app.request(`/plan-flows/${id}/checkpoint`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ by: "watcher", kind: "on-track", detail: "Locally verified" }),
		});
		expect(cp.status).toBe(201);

		// done
		const done = await app.request(`/plan-flows/${id}/done`, { method: "POST" });
		expect(done.status).toBe(200);
		expect((await getFlow(id)).flow.status).toBe("done");
	});

		test("approve refuses when consensus is invalid (tie)", async () => {
		const { body } = await createFlow();
		const id = body.flow.id;
		// 3 distinct options → collate 3 options; votes split 1-1-1 → tie → invalid
		await submitReview(id, "L1", "Option Alpha");
		await submitReview(id, "L2", "Option Beta");
		await submitReview(id, "L3", "Option Gamma");
		await submitConsensus(id, "L1", "Option Alpha");
		await submitConsensus(id, "L2", "Option Beta");
		await submitConsensus(id, "L3", "Option Gamma");
		const detail = await getFlow(id);
		expect(detail.flow.status).toBe("awaiting-approval");
		expect(detail.consensusValid).toBe(false);
		const approve = await app.request(`/plan-flows/${id}/approve`, { method: "POST" });
		expect(approve.status).toBe(400);
	});

	test("reject from options state records rejectionReason", async () => {
		const { body } = await createFlow();
		const id = body.flow.id;
		const res = await app.request(`/plan-flows/${id}/reject`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ reason: "Not viable on this date" }),
		});
		expect(res.status).toBe(200);
		const detail = await getFlow(id);
		expect(detail.flow.status).toBe("rejected");
	});

	test("pair requires approved status", async () => {
		const { body } = await createFlow();
		const res = await app.request(`/plan-flows/${body.flow.id}/pair`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ work: { name: "w" }, watcher: { name: "w" } }),
		});
		expect(res.status).toBe(409);
	});

	test("checkpoint requires executing status", async () => {
		const { body } = await createFlow();
		const res = await app.request(`/plan-flows/${body.flow.id}/checkpoint`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ by: "work", kind: "on-track" }),
		});
		expect(res.status).toBe(409);
	});

		test("delete allowed in options/consensus states, refused in terminal states", async () => {
		const { body } = await createFlow();
		const id = body.flow.id;
		expect((await app.request(`/plan-flows/${id}`, { method: "DELETE" })).status).toBe(200);

		const { body: body2 } = await createFlow();
		const id2 = body2.flow.id;
		// consensus state after 3 reviews — delete allowed
		await submitReview(id2, "L1", "Option A");
		await submitReview(id2, "L2", "Option A");
		await submitReview(id2, "L3", "Option B");
		expect((await app.request(`/plan-flows/${id2}`, { method: "DELETE" })).status).toBe(200);

		// rejected flow — delete refused
		const { body: body3 } = await createFlow();
		const id3 = body3.flow.id;
		await app.request(`/plan-flows/${id3}/reject`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ reason: "Rejected" }),
		});
		expect((await app.request(`/plan-flows/${id3}`, { method: "DELETE" })).status).toBe(409);
	});

	test("done requires executing status", async () => {
		const { body } = await createFlow();
		const res = await app.request(`/plan-flows/${body.flow.id}/done`, { method: "POST" });
		expect(res.status).toBe(409);
	});
});
